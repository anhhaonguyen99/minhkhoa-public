// Sửa / huỷ phiếu điều chỉnh công nợ (DC…) và chiết khấu (CK…), và ô "Thời gian" (ngày + giờ)
// cho các phiếu công nợ. Phiếu được ghi thẳng vào kho chứa nó (thường là sổ chung) qua
// updateSpace, nên sửa được cả khi đang mở kho khác. Huỷ giữ bản sao phiếu trong deletedDocs.
import {modal} from './compact-ui.js';
import {esc} from './workspace-redesign.js';
import {moneyInput} from './commerce-actions.js';
import {debtChanged} from './all-spaces.js';
import {isAnchor,openAnchorEdit,openAnchorCancel} from './debt-anchor.js';
import {docActions} from './doc-cancel.js';
import {COMMON,khoField,cleanKho} from './kho-tag.js';

const fmt=n=>new Intl.NumberFormat('vi-VN').format(Math.round(Number(n||0)));
const dmy=d=>d.slice(8,10)+'/'+d.slice(5,7)+'/'+d.slice(0,4);
// Giờ Việt Nam dạng "yyyy-mm-ddThh:mm" cho ô datetime-local.
export const vnLocal=(ms=Date.now())=>new Date(ms+7*3600e3).toISOString().slice(0,16);
export const timeField=(value=vnLocal(),label='Thời gian')=>`<label>${label}<input name="at" type="datetime-local" value="${esc(value)}" required></label>`;
export function readTime(v){
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(v||'')))throw Error('Nhập thời gian hợp lệ (ngày và giờ).');
  return {date:v.slice(0,10),at:v+':00+07:00'};
}
const localOf=doc=>{const t=Date.parse(doc.soldAt||doc.createdAt||'');return !Number.isNaN(t)&&vnLocal(t).slice(0,10)===doc.date?vnLocal(t):doc.date+'T08:00'};
function assertOpen(s,...dates){const through=s.periodClose?.through;for(const d of dates)if(through&&d<=through)throw Error(`Sổ đã chốt đến ${dmy(through)}: không sửa / huỷ phiếu trong kỳ đó.`)}

export function reviseAdjustment(s,id,{date,at,kind,amount,reason,kho},by=''){
  const d=(s.debtAdjustments||[]).find(x=>x.id===id);if(!d)throw Error('Không tìm thấy phiếu (có thể đã bị huỷ ở nơi khác).');
  if(d.status==='cancelled')throw Error('Phiếu đã huỷ, không sửa được.');
  assertOpen(s,d.date,date);
  const value=Number(amount);if(!Number.isSafeInteger(value)||value<=0)throw Error('Số tiền phải là số nguyên đồng lớn hơn 0.');
  if(!String(reason||'').trim())throw Error('Nhập lý do / diễn giải.');
  const k=d.kind==='discount'?'discount':kind==='increase'?'increase':'decrease',signed=k==='increase'?value:-value;
  if(kho)d.kho=cleanKho(kho);
  Object.assign(d,{date,soldAt:at,kind:k,amount:signed,reason:String(reason).trim(),editedAt:new Date().toISOString(),...(by?{editedBy:by}:{})});
  for(const l of s.ledger||[])if(l.orderId===id){l.date=date;l.amount=signed;l.description=d.reason}
  return d;
}
export function cancelAdjustment(s,id,{reason,by=''}){
  const d=(s.debtAdjustments||[]).find(x=>x.id===id);if(!d)throw Error('Không tìm thấy phiếu (có thể đã bị huỷ ở nơi khác).');
  assertOpen(s,d.date);
  if(!String(reason||'').trim())throw Error('Cần ghi lý do huỷ.');
  s.debtAdjustments=s.debtAdjustments.filter(x=>x.id!==id);
  s.ledger=(s.ledger||[]).filter(l=>l.orderId!==id);
  s.deletedDocs=[...(s.deletedDocs||[]),{id:'deleted-'+id,kind:'debt_adjustment',docNo:d.docNo,date:d.date,customerId:d.customerId,total:Math.abs(Number(d.amount||0)),reason:String(reason).trim(),by,at:new Date().toISOString(),data:structuredClone(d)}];
  return d;
}

function openEdit(c,spaceId,doc,done){
  const discount=doc.kind==='discount',m=modal(`Sửa ${discount?'chiết khấu':'điều chỉnh công nợ'} · ${doc.docNo}`);
  m.body.innerHTML=`<form><div class="form-grid">${timeField(localOf(doc))}${spaceId===COMMON?khoField(doc.kho):''}
    <label>Số tiền (₫)<input name="amount" inputmode="numeric" data-money value="${fmt(Math.abs(doc.amount))}" required></label>
    ${discount?'':`<label>Loại điều chỉnh<select name="kind"><option value="increase" ${doc.amount>0?'selected':''}>Tăng công nợ</option><option value="decrease" ${doc.amount<0?'selected':''}>Giảm công nợ</option></select></label>`}
    <label>Lý do / Diễn giải<input name="reason" required value="${esc(doc.reason||'')}"></label></div>
    <p class="cloud-error" data-error role="alert"></p><div class="modal-actions"><button type="button" class="btn outline" data-close>Huỷ</button><button class="btn primary" type="submit">Lưu thay đổi</button></div></form>`;
  const form=m.body.querySelector('form');m.body.querySelector('[data-close]').onclick=m.close;
  form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('[type="submit"]');if(b.disabled)return;b.disabled=true;
    try{const v=Object.fromEntries(new FormData(form)),{date,at}=readTime(v.at),amount=moneyInput(v.amount);
      await c.updateSpace(spaceId,next=>reviseAdjustment(next,doc.id,{date,at,kind:v.kind,amount,reason:v.reason,kho:v.kho},c.username||''));
      debtChanged();m.close();c.render?.();c.toast?.('Đã sửa phiếu '+doc.docNo);done?.();
    }catch(err){form.querySelector('[data-error]').textContent=err.message}finally{b.disabled=false}};
}
function openCancel(c,spaceId,doc,done){
  const m=modal('Huỷ phiếu · '+doc.docNo);
  m.body.innerHTML=`<form><p>Huỷ phiếu <b>${esc(doc.docNo)}</b> (${doc.amount>0?'tăng':'giảm'} công nợ <b>${fmt(Math.abs(doc.amount))} ₫</b>). Công nợ của khách sẽ tính lại như chưa có phiếu này; bản sao phiếu và lý do huỷ được lưu lại.</p>
    <label>Lý do huỷ<input name="reason" required placeholder="VD: lập nhầm, trùng phiếu…"></label>
    <p class="cloud-error" data-error role="alert"></p><div class="modal-actions"><button type="button" class="btn outline" data-close>Không huỷ</button><button class="btn primary danger-btn" type="submit">Huỷ phiếu</button></div></form>`;
  const form=m.body.querySelector('form');m.body.querySelector('[data-close]').onclick=m.close;
  form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('[type="submit"]');if(b.disabled)return;b.disabled=true;
    try{const reason=new FormData(form).get('reason');
      await c.updateSpace(spaceId,next=>cancelAdjustment(next,doc.id,{reason,by:c.username||''}));
      debtChanged();m.close();c.render?.();c.toast?.('Đã huỷ phiếu '+doc.docNo);done?.();
    }catch(err){form.querySelector('[data-error]').textContent=err.message}finally{b.disabled=false}};
}
// Hành động cho popup chứng từ (document-view.js): phiếu nằm ở kho spaceId.
export function adjustActions(c,spaceId,done){
  if(c?.readonly||!c?.updateSpace||!spaceId)return {};
  // Huỷ: phiếu còn, trạng thái "Đã huỷ" (doc-cancel.js). Xoá hẳn: chỉ admin.
  const da=docActions(c,spaceId,done);void openCancel;
  return {editDebt:doc=>isAnchor(doc)?openAnchorEdit(c,doc,done):openEdit(c,spaceId,doc,done),cancelDebt:doc=>isAnchor(doc)?openAnchorCancel(c,doc,done):da.cancelDoc(doc),...(da.deleteDoc?{deleteDebt:doc=>isAnchor(doc)?openAnchorCancel(c,doc,done,true):da.deleteDoc(doc)}:{})};
}
