// "Điều chỉnh công nợ đầu kỳ" (chốt nợ): tại thời điểm áp dụng T, nợ của một khách (cộng mọi
// kho) là đúng X. Sửa / thêm / xoá chứng từ trước T không làm đổi X; chứng từ sau T cộng tiếp.
//
// Cách làm: mỗi kho có khách đó giữ một phiếu "anchor" (debtAdjustments kind 'anchor') và một
// dòng công nợ (type 'debt_anchor') tại T. Số tiền của dòng được tính lại mỗi lần lưu:
//   kho giữ số chốt (sổ chung): X − nợ của kho này trước T
//   các kho khác:               0 − nợ của kho này trước T
// Cộng các kho lại: nợ tại T = X. Mỗi kho chỉ cần dữ liệu của chính nó để tính lại, nên sửa
// hoá đơn cũ ở kho nào thì phần bù của kho đó tự đổi theo trong cùng lần lưu. Mọi trang công
// nợ / báo cáo / "Nợ cũ" dùng sổ công nợ như bình thường, không cần sửa cách tính.
import {gidOf} from './customer-sync.js';
import {modal} from './compact-ui.js';
import {esc} from './workspace-redesign.js';
import {debtChanged} from './all-spaces.js';
import {commonSpaceId,prepareCommon,ensureCustomer} from './common-book.js';
import {khoField,cleanKho} from './kho-tag.js';

export const isAnchor=d=>d?.kind==='anchor';
export const ANCHOR_LABEL='Điều chỉnh công nợ đầu kỳ';
const fmt=n=>new Intl.NumberFormat('vi-VN').format(Math.round(Number(n||0)));
const dmy=d=>d.slice(8,10)+'/'+d.slice(5,7)+'/'+d.slice(0,4);
const vnKey=iso=>{const t=Date.parse(iso||'');return Number.isNaN(t)?'':new Date(t+7*3600e3).toISOString().slice(0,16)};
export const anchorText=a=>`${dmy(a.at.slice(0,10))} ${a.at.slice(11,16)}`;

// Tính lại mọi phiếu chốt của một kho. Gọi trước mỗi lần lưu. Trả về số dòng đã đổi.
export function recomputeAnchors(s,only=null){
  const anchors=(s.debtAdjustments||[]).filter(d=>isAnchor(d)&&d.status!=='cancelled'&&(!only||d===only));if(!anchors.length)return 0;
  let docs=null;const docOf=id=>{if(!docs){docs=new Map();for(const list of [s.orders,s.inventoryDocs,s.cashVouchers,s.debtAdjustments])for(const d of list||[])docs.set(d.id,d)}return docs.get(id)};
  // Thời điểm của một dòng công nợ: giờ của chứng từ nếu cùng ngày, không có giờ thì đầu ngày.
  const keyOf=l=>{const d=docOf(l.orderId),t=vnKey(d?.soldAt||d?.createdAt);return t&&t.slice(0,10)===l.date?t:l.date+'T00:00'};
  const want=new Set(anchors.map(a=>a.customerId)),byCust=new Map();
  for(const l of s.ledger||[])if(want.has(l.customerId)){let x=byCust.get(l.customerId);if(!x)byCust.set(l.customerId,x=[]);x.push(l)}
  const customers=new Map((s.customers||[]).map(c=>[c.id,c]));let changed=0;s.ledger??=[];
  for(const a of anchors){
    let before=Number(customers.get(a.customerId)?.openingDebt||0),entry=null;
    for(const l of byCust.get(a.customerId)||[]){if(l.orderId===a.id){entry=l;continue}if(l.date<a.date||(l.date===a.date&&keyOf(l)<a.at))before+=Number(l.amount||0)}
    const amount=(a.holder?Number(a.targetTotal||0):0)-before;
    if(a.amount!==amount){a.amount=amount;changed++}
    if(!entry){s.ledger.push({id:a.id+'-ledger',customerId:a.customerId,orderId:a.id,orderNo:a.docNo,date:a.date,amount,type:'debt_anchor',anchorId:a.anchorId,holder:!!a.holder,description:a.reason||ANCHOR_LABEL});changed++}
    else if(entry.amount!==amount||entry.date!==a.date||entry.description!==(a.reason||ANCHOR_LABEL)){Object.assign(entry,{amount,date:a.date,description:a.reason||ANCHOR_LABEL});changed++}
  }
  // New list objects: caches of debt figures are keyed by the lists (customer-register.js).
  if(changed&&!only){s.ledger=[...s.ledger];s.debtAdjustments=[...s.debtAdjustments]}
  return changed;
}

// Nợ của khách (cộng các kho đã tải) trước thời điểm T, chưa tính phiếu chốt anchorId.
export function debtBefore(spaces,key,at,skipAnchor=''){
  let n=0;
  for(const sp of spaces){const s=sp.data||{},cu=(s.customers||[]).find(c=>gidOf(c)===key);if(!cu)continue;
    const copy={...s,debtAdjustments:(s.debtAdjustments||[]).filter(d=>d.anchorId!==skipAnchor),ledger:(s.ledger||[]).filter(l=>!(skipAnchor&&l.anchorId===skipAnchor))};
    const probe={id:'probe',anchorId:'probe',kind:'anchor',customerId:cu.id,at,date:at.slice(0,10),holder:false,targetTotal:0};
    copy.debtAdjustments=[...copy.debtAdjustments,probe];recomputeAnchors(copy,probe);n+=-probe.amount;
  }
  return n;
}

// Ghi (hoặc sửa) một phiếu chốt vào mọi kho có khách đó. Kho sổ chung giữ số chốt.
export async function saveAnchor(c,spaces,key,{at,target,reason,kho},anchorId=''){
  const holder=commonSpaceId(spaces,c),id=anchorId||c.id('anchor');let docNo='';
  const order=[...spaces].sort((a,b)=>(b.id===holder)-(a.id===holder));
  for(const sp of order){
    const isHolder=sp.id===holder;
    if(!isHolder&&!(sp.data?.customers||[]).some(x=>gidOf(x)===key)&&!(sp.data?.debtAdjustments||[]).some(d=>d.anchorId===id))continue;
    await c.updateSpace(sp.id,next=>{
      let cu;if(isHolder){prepareCommon(next);cu=ensureCustomer(next,key,spaces)}else cu=(next.customers||[]).find(x=>gidOf(x)===key);
      if(!cu)return;
      const through=next.periodClose?.through;if(through&&at.slice(0,10)<=through)throw Error(`${sp.name}: sổ đã chốt đến ${dmy(through)}, chọn thời gian áp dụng sau ngày đó.`);
      next.debtAdjustments??=[];next.ledger??=[];
      let doc=next.debtAdjustments.find(d=>d.anchorId===id);
      if(!doc){
        if(!docNo){const n=Math.max(Number(next.periodClose?.floors?.DC||0),...next.debtAdjustments.filter(d=>/^DC\d+$/.test(d.docNo||'')).map(d=>Number(d.docNo.slice(2))))+1;docNo='DC'+String(n).padStart(5,'0')}
        doc={id:isHolder?id:id+'@'+sp.id,anchorId:id,docNo,kind:'anchor',status:'posted',customerId:cu.id,amount:0,createdAt:new Date().toISOString()};next.debtAdjustments.push(doc);
      }else{docNo||=doc.docNo;if(through&&doc.date<=through)throw Error(`${sp.name}: phiếu nằm trong kỳ đã chốt.`)}
      if(isHolder)doc.kho=cleanKho(kho||doc.kho);
      Object.assign(doc,{customerId:cu.id,holder:isHolder,at,date:at.slice(0,10),soldAt:at+':00+07:00',targetTotal:target,reason:String(reason||'').trim()||ANCHOR_LABEL,...(anchorId?{editedAt:new Date().toISOString(),editedBy:c.username||''}:{})});
      recomputeAnchors(next);
    });
  }
  return {id,docNo};
}
// remove=false: huỷ (phiếu còn ở mọi kho, trạng thái "Đã huỷ", gỡ dòng công nợ); remove=true: xoá hẳn (admin).
export async function cancelAnchor(c,spaces,anchorId,reason,remove=false){
  if(!String(reason||'').trim())throw Error('Cần ghi lý do huỷ.');
  for(const sp of spaces){
    if(!(sp.data?.debtAdjustments||[]).some(d=>d.anchorId===anchorId))continue;
    await c.updateSpace(sp.id,next=>{
      const doc=(next.debtAdjustments||[]).find(d=>d.anchorId===anchorId);if(!doc)return;
      const through=next.periodClose?.through;if(through&&doc.date<=through)throw Error(`${sp.name}: phiếu nằm trong kỳ đã chốt.`);
      next.ledger=(next.ledger||[]).filter(l=>l.orderId!==doc.id);
      if(!remove){Object.assign(doc,{status:'cancelled',cancelReason:String(reason).trim(),cancelledAt:new Date().toISOString(),...(c.username?{cancelledBy:c.username}:{})});return}
      next.debtAdjustments=next.debtAdjustments.filter(d=>d.anchorId!==anchorId);
      if(doc.holder)next.deletedDocs=[...(next.deletedDocs||[]),{id:'deleted-'+doc.id,kind:'debt_anchor',docNo:doc.docNo,date:doc.date,customerId:doc.customerId,total:Number(doc.targetTotal||0),reason:String(reason).trim(),by:c.username||'',at:new Date().toISOString(),data:structuredClone(doc)}];
    });
  }
}

// Form sửa / huỷ một phiếu chốt (mở từ popup chứng từ).
export async function openAnchorEdit(c,doc,done){
  const m=modal(`Sửa ${ANCHOR_LABEL.toLowerCase()} · ${doc.docNo}`);m.body.innerHTML='<p>Đang tải số liệu các kho…</p>';
  let spaces;try{spaces=await c.loadAllSpaces()}catch(e){m.body.innerHTML=`<p class="cloud-error">${esc(e.message)}</p>`;return}
  const holderSpace=spaces.find(sp=>(sp.data?.debtAdjustments||[]).some(d=>d.anchorId===doc.anchorId&&d.holder)),holderDoc=holderSpace?.data.debtAdjustments.find(d=>d.anchorId===doc.anchorId&&d.holder)||doc;
  const cu=(holderSpace?.data.customers||[]).find(x=>x.id===holderDoc.customerId),key=cu?gidOf(cu):'';
  if(!key){m.body.innerHTML='<p class="cloud-error">Không tìm thấy khách hàng của phiếu.</p>';return}
  m.body.innerHTML=anchorForm({at:holderDoc.at,target:holderDoc.targetTotal,reason:holderDoc.reason,kho:holderDoc.kho,label:'Lưu thay đổi'});
  bindAnchorForm(m,c,spaces,key,holderDoc.anchorId,done);
}
export async function openAnchorCancel(c,doc,done,remove=false){
  const w=remove?'Xoá':'Huỷ',m=modal(w+' phiếu · '+doc.docNo);
  m.body.innerHTML=`<form><p>${w} <b>${ANCHOR_LABEL.toLowerCase()}</b> <b>${esc(doc.docNo)}</b> (nợ chốt ${fmt(doc.targetTotal)} ₫ lúc ${esc(anchorText(doc))}). Công nợ của khách sẽ tính lại như chưa chốt. ${remove?'Phiếu và số phiếu bị xoá hẳn ở mọi kho; bản sao và lý do được lưu trong nhật ký.':'Phiếu vẫn còn với trạng thái <b>Đã huỷ</b> và giữ số phiếu.'}</p>
    <label>Lý do ${w.toLowerCase()}<input name="reason" required placeholder="VD: chốt nhầm số, nhầm ngày…"></label><p class="cloud-error" data-error role="alert"></p>
    <div class="modal-actions"><button type="button" class="btn outline" data-close>Không ${w.toLowerCase()}</button><button class="btn primary danger-btn" type="submit">${w} phiếu</button></div></form>`;
  const form=m.body.querySelector('form');m.body.querySelector('[data-close]').onclick=m.close;
  form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('[type=submit]');if(b.disabled)return;b.disabled=true;
    try{const spaces=await c.loadAllSpaces();await cancelAnchor(c,spaces,doc.anchorId,new FormData(form).get('reason'),remove);debtChanged();m.close();c.render?.();c.toast?.(`Đã ${w.toLowerCase()} phiếu ${doc.docNo}`);done?.()}
    catch(err){form.querySelector('[data-error]').textContent=err.message}finally{b.disabled=false}};
}
function anchorForm({at,target,reason,label,kho}){
  return `<form><div class="form-grid"><label>Thời gian áp dụng<input name="at" type="datetime-local" value="${esc(at)}" required></label>${khoField(kho)}
    <label>Nợ đầu kỳ tại thời điểm đó (₫)<input name="amount" inputmode="numeric" data-money="signed" value="${target===''||target===undefined?'':fmt(target)}" placeholder="Ví dụ: 900.000.000" required></label>
    <label>Lý do / Diễn giải<input name="reason" value="${esc(reason||'')}" placeholder="${ANCHOR_LABEL}"></label></div>
    <p class="anchor-preview muted" data-preview></p><p class="cloud-error" data-error role="alert"></p>
    <div class="modal-actions"><button type="button" class="btn outline" data-close>Huỷ</button><button class="btn primary" type="submit">${label}</button></div></form>`;
}
// Số tiền nhập: cho phép số âm (khách trả trước) dạng "-1.000.000".
export function parseTarget(v){const s=String(v||'').trim(),neg=/^[-−]/.test(s),n=Number(s.replace(/[^\d]/g,''));if(!s||!Number.isSafeInteger(n))throw Error('Nhập số nợ đầu kỳ (số nguyên đồng).');return neg?-n:n}
export function bindAnchorForm(m,c,spaces,key,anchorId,done){
  const form=m.body.querySelector('form'),preview=form.querySelector('[data-preview]');
  m.body.querySelector('[data-close]').onclick=m.close;
  const show=()=>{try{const at=form.at.value;if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at)){preview.textContent='';return}
    const before=debtBefore(spaces,key,at,anchorId),t=form.amount.value.trim()?parseTarget(form.amount.value):null;
    preview.innerHTML=`Nợ tính đến ${esc(anchorText({at}))} hiện là <b>${fmt(before)} ₫</b>${t===null?'':` → chốt <b>${fmt(t)} ₫</b>, phiếu tự điều chỉnh <b>${t-before>=0?'+':''}${fmt(t-before)} ₫</b>`}. Sửa chứng từ trước thời điểm này về sau không làm đổi số nợ đã chốt.`}catch{preview.textContent=''}};
  form.at.oninput=show;form.amount.oninput=show;show();
  form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('[type=submit]');if(b.disabled)return;b.disabled=true;
    try{const at=form.at.value;if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at))throw Error('Nhập thời gian áp dụng (ngày và giờ).');
      const r=await saveAnchor(c,spaces,key,{at,target:parseTarget(form.amount.value),reason:form.reason.value,kho:form.kho?.value},anchorId);
      debtChanged();m.close();c.render?.();c.toast?.(`Đã lưu ${ANCHOR_LABEL.toLowerCase()} ${r.docNo}`);done?.();
    }catch(err){form.querySelector('[data-error]').textContent=err.message}finally{b.disabled=false}};
}
export {anchorForm};
