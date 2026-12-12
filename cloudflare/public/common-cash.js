// Sổ quỹ chung của cả xưởng: mọi quỹ tiền mặt / tài khoản ngân hàng và mọi phiếu thu, phiếu chi
// nằm ở sổ chung (kho "soquy", common-book.js). Các kho hàng không giữ quỹ riêng nữa.
//
//  - Tiền khách trả ngay trên hoá đơn bán: hoá đơn ở kho bán (ghi nợ +tổng tiền), phiếu thu ở sổ
//    chung (−tiền đã trả, id "rc-<id hoá đơn>", saleOrderId/saleSpace trỏ về hoá đơn). Hai bên
//    ở hai cơ sở dữ liệu nên phiếu thu được ghi ngay sau khi lưu hoá đơn; hoá đơn nào chưa ghi
//    xong được nhớ trên máy (localStorage) và ghi lại ở lần mở app sau. Ghi theo từng hoá đơn,
//    nên hai người bán cùng lúc không xoá nhầm phiếu của nhau.
//  - Lập / sửa phiếu thu chi ở trang Sổ quỹ ghi thẳng vào sổ chung bằng updateSpace.
// Tài khoản không vào được sổ chung (tài khoản 1 kho cũ) vẫn dùng quỹ của kho như trước.
import {COMMON,prepareCommon,ensureCustomer} from './common-book.js';
import {postVoucher,reviseVoucher,accountBalance,CASH_KINDS,CASH_REASONS,typeOptions,typeValue,readType} from './cashbook.js';
import {gidOf} from './customer-sync.js';
import {modal} from './compact-ui.js';
import {esc} from './workspace-redesign.js';
import {debtChanged} from './all-spaces.js';
import {moneyValue,parseMoney} from './money-field.js';
import {khoField,cleanKho} from './kho-tag.js';

const fmt=n=>new Intl.NumberFormat('vi-VN').format(Math.round(Number(n||0)));
const vnLocal=(ms=Date.now())=>new Date(ms+7*3600e3).toISOString().slice(0,16);
const localOf=v=>{const t=Date.parse(v.soldAt||v.createdAt||'');return !Number.isNaN(t)&&vnLocal(t).slice(0,10)===v.date?vnLocal(t):v.date+'T08:00'};

// Dùng sổ quỹ chung khi tài khoản vào được nhiều kho, có kho Sổ quỹ.
export const useCommonCash=c=>!!c&&c.spaceCount>1&&!!c.updateSpace&&(c.spaceIds||[]).includes(COMMON);

// ---- danh sách quỹ / tài khoản của sổ chung (để chọn khi bán hàng) -------------------------
let funds=null,fundsLoading=null;
export function commonFunds(c,render=c.render){
  if(c.scope===COMMON)return c.getState().cashAccounts||[];
  if(!funds&&!fundsLoading&&c.readSpace)fundsLoading=c.readSpace(COMMON).then(sp=>{funds=prepareCommon(structuredClone(sp.data||{})).cashAccounts;fundsLoading=null;render?.()}).catch(()=>{fundsLoading=null});
  return funds;
}
export const refreshFunds=(list)=>{funds=list?structuredClone(list):null};

// ---- tiền thu trên hoá đơn → phiếu thu ở sổ chung ------------------------------------------
export const receiptIdOf=orderId=>'rc-'+orderId;
const PENDING='mk-sale-receipts:';
const pendingGet=sid=>{try{return JSON.parse(localStorage.getItem(PENDING+sid)||'[]')}catch{return []}};
const pendingSet=(sid,ids)=>{try{ids.length?localStorage.setItem(PENDING+sid,JSON.stringify(ids)):localStorage.removeItem(PENDING+sid)}catch{}};

// Ghi / sửa / gỡ phiếu thu của các hoá đơn orderIds (kho spaceId, dữ liệu kho khoState) vào sổ chung next.
export function applySaleReceipts(next,spaceId,khoState,orderIds){
  prepareCommon(next);next.deletedDocs??=[];let changed=0;
  const orders=new Map((khoState.orders||[]).map(o=>[o.id,o]));
  for(const orderId of orderIds){
    const vid=receiptIdOf(orderId),old=next.cashVouchers.find(v=>v.id===vid),o=orders.get(orderId);
    const want=o&&o.receiptSpace===COMMON&&Number(o.paid)>0&&o.status!=='cancelled'?o:null;
    if(old&&want&&old.amount===Number(want.paid)&&old.date===want.date&&old.accountId===want.accountId&&old.saleOrderNo===want.orderNo&&old.soldAt===(want.soldAt||old.soldAt)&&next.ledger.some(l=>l.orderId===vid&&l.customerId===old.customerId)&&next.customers.find(c=>c.id===old.customerId&&gidOf(c)===gidOf((khoState.customers||[]).find(x=>x.id===want.customerId)||{})))continue;
    if(old){next.cashVouchers=next.cashVouchers.filter(v=>v.id!==vid);next.cashEntries=next.cashEntries.filter(e=>e.voucherId!==vid);next.ledger=next.ledger.filter(l=>l.orderId!==vid);changed++}
    if(!want){if(old)next.deletedDocs.push({id:'deleted-'+vid+'-'+Date.now(),kind:'cash_voucher',docNo:old.no,date:old.date,customerId:old.customerId||'',total:Number(old.amount||0),reason:o?`Hoá đơn ${o.orderNo} không còn tiền thu`:'Hoá đơn đã xoá',by:'',at:new Date().toISOString(),data:structuredClone(old)});continue}
    const kc=(khoState.customers||[]).find(x=>x.id===want.customerId);if(!kc)throw Error('Không tìm thấy khách của hoá đơn '+want.orderNo+'.');
    const cu=ensureCustomer(next,gidOf(kc),[{id:spaceId,data:khoState}]);
    const ids={cv:vid,ce:vid+'-ce',ledger:vid+'-l'},v=postVoucher(next,{kind:'receipt',date:want.date,accountId:want.accountId,reason:'customer',customerId:cu.id,amount:Number(want.paid),invoice:true,note:`Thu tiền bán hàng ${want.orderNo}`},p=>ids[p]||vid+'-'+p);
    if(old){v.no=old.no;v.createdAt=old.createdAt||v.createdAt}
    Object.assign(v,{saleOrderId:orderId,saleOrderNo:want.orderNo,saleSpace:spaceId,...(want.soldAt?{soldAt:want.soldAt}:{})});
    const l=next.ledger.find(x=>x.orderId===vid);if(l){l.orderNo=v.no;l.description=`Thu tiền bán hàng ${want.orderNo} (${v.no})`}
    changed++;
  }
  return changed;
}

// Ghi phiếu thu của các hoá đơn vừa lập / sửa / xoá. Không chặn người dùng; lỗi thì nhớ để ghi lại.
export async function syncSaleReceipts(c,orderIds=[]){
  if(!useCommonCash(c)||c.scope===COMMON)return 0;
  const sid=c.scope,ids=[...new Set([...pendingGet(sid),...orderIds])];if(!ids.length)return 0;
  pendingSet(sid,ids);
  try{const {result}=await c.updateSpace(COMMON,next=>applySaleReceipts(next,sid,c.getState(),ids));pendingSet(sid,pendingGet(sid).filter(x=>!ids.includes(x)));if(result)debtChanged();return result}
  catch(error){console.warn('sale receipts',error);c.toast?.('Chưa ghi được tiền thu của hoá đơn vào Sổ quỹ chung, app sẽ ghi lại sau: '+error.message);return -1}
}
export const pendingSaleReceipts=c=>c?.scope?pendingGet(c.scope).length:0;

// ---- lập / sửa phiếu thu chi ở sổ chung ----------------------------------------------------
const REASONS={receipt:CASH_KINDS.receipt.map(k=>[k,CASH_REASONS[k]]),payment:CASH_KINDS.payment.map(k=>[k,CASH_REASONS[k]])};

// spaceId: kho chứa phiếu (phiếu mới: sổ chung). existing: phiếu đang sửa (hoặc null). kind: 'receipt' | 'payment'.
export async function openCashForm(c,{spaceId=COMMON,kind,existing=null,done}={}){
  // Sổ chung: mẫu mới (cash-voucher-form.js). Mẫu dưới chỉ còn cho phiếu cũ nằm ở kho hàng.
  if(spaceId===COMMON)return import('./cash-voucher-form.js').then(x=>x.openVoucherForm(c,{kind:existing?.kind||kind,existing,done}));
  kind=existing?.kind||kind;const receipt=kind==='receipt';
  const m=modal(existing?`Sửa ${receipt?'phiếu thu':'phiếu chi'} · ${existing.no}`:receipt?'Tạo phiếu thu':'Tạo phiếu chi');
  m.body.innerHTML='<p>Đang tải quỹ / tài khoản…</p>';
  let target;try{target=prepareCommon(structuredClone((await c.readSpace(spaceId)).data||{}))}catch(err){m.body.innerHTML=`<p class="cloud-error">${esc(err.message)}</p>`;return}
  const local=c.getState(),customers=[...new Map([...(local.customers||[]),...(target.customers||[])].map(x=>[gidOf(x),x])).values()].sort((a,b)=>String(a.name).localeCompare(String(b.name),'vi'));
  const suppliers=[...new Set([...(target.suppliers||[]).map(x=>x.name),...(local.suppliers||[]).map(x=>x.name),...(local.inventoryDocs||[]).filter(d=>d.supplier).map(d=>d.supplier),...(target.cashVouchers||[]).filter(v=>v.reason==='supplier').map(v=>v.party)].filter(Boolean))].sort((a,b)=>a.localeCompare(b,'vi'));
  const accounts=a=>target.cashAccounts.filter(x=>!x.closed||x.id===a).map(x=>`<option value="${esc(x.id)}" ${x.id===a?'selected':''}>${esc(x.name)}${x.type==='bank'&&x.accountNumber?' · '+esc(x.accountNumber):''}</option>`).join('');
  const ex=existing||{},exGid=gidOf(target.customers.find(x=>x.id===ex.customerId)||{});
  m.body.innerHTML=`<form><div class="form-grid">
    <label>Thời gian<input name="at" type="datetime-local" value="${esc(existing?localOf(existing):vnLocal())}" required></label>
    <label>Số tiền (₫)<input name="amount" inputmode="numeric" data-money value="${existing?moneyValue(existing.amount):''}" placeholder="Ví dụ: 600.000" required></label>
    <label>Quỹ / tài khoản<select name="accountId" required>${accounts(ex.accountId)}</select></label>${spaceId===COMMON?khoField(ex.kho):''}
    <label>Loại ${receipt?"thu":"chi"}<select name="reason">${typeOptions(target,kind).map(o=>`<option value="${esc(o.value)}" ${o.value===typeValue(ex)?'selected':''}>${esc(o.label)}</option>`).join('')}</select></label></div>
    <div class="form-grid" data-reason-fields></div>
    <label>Ghi chú<textarea name="note" placeholder="Có thể bỏ trống">${esc(ex.note||'')}</textarea></label>
    <p class="muted">Lưu ở sổ quỹ chung của xưởng${spaceId!==COMMON?` (phiếu cũ nằm ở kho ${esc(spaceId)})`:', tính vào kho đã chọn'}.</p>
    <p class="cloud-error" data-error role="alert"></p><div class="modal-actions"><button type="button" class="btn outline" data-close>Đóng</button><button class="btn primary" type="submit">${existing?'Lưu thay đổi':receipt?'Lưu phiếu thu':'Lưu phiếu chi'}</button></div></form>`;
  const form=m.body.querySelector('form'),reason=form.elements.reason,box=form.querySelector('[data-reason-fields]');
  const fields=()=>{const r=reason.value;box.innerHTML=r==='customer'?`<label>Khách hàng<select name="customerKey"><option value="">Chọn khách hàng</option>${customers.map(x=>`<option value="${esc(gidOf(x))}" ${gidOf(x)===exGid?'selected':''}>${esc(x.code?x.code+' · ':'')}${esc(x.name)}</option>`).join('')}</select></label>`
    :r==='supplier'?`<label>Nhà cung cấp<input name="party" list="cash-suppliers" required value="${esc(ex.reason==='supplier'?ex.party||'':'')}" placeholder="Tên nhà cung cấp"><datalist id="cash-suppliers">${suppliers.map(x=>`<option value="${esc(x)}">`).join('')}</datalist></label>`
    :r==='transfer_in'||r==='transfer_out'?`<label>${r==='transfer_in'?'Tài khoản chuyển đi':'Tài khoản nhận chuyển'}<select name="counterAccountId" required>${accounts(ex.counterAccountId)}</select></label>`
    :`<label>Đối tượng / diễn giải<input name="party" value="${esc(ex.party||'')}" placeholder="Có thể bỏ trống"></label>`};
  const fieldsEnhanced=()=>{fields();const sel=box.querySelector('select[name="customerKey"]');if(sel&&c.enhanceSelect)c.enhanceSelect(sel,'customer')};
  reason.onchange=fieldsEnhanced;fieldsEnhanced();
  m.body.querySelector('[data-close]').onclick=m.close;
  const ids=[],make=p=>{const i=make.n++;return ids[i]||(ids[i]=c.id(p))};
  form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('[type="submit"]');if(b.disabled)return;b.disabled=true;
    try{
      const v=Object.fromEntries(new FormData(form));
      if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v.at||''))throw Error('Nhập thời gian hợp lệ (ngày và giờ).');
      const amount=parseMoney(v.amount,{empty:NaN});if(!Number.isSafeInteger(amount)||amount<=0)throw Error('Số tiền phải là số nguyên đồng lớn hơn 0.');
      if(v.reason==='customer'&&!v.customerKey)throw Error('Chọn khách hàng.');
      const date=v.at.slice(0,10),at=v.at+':00+07:00',src=[{id:c.scope,data:local}];
      const {data}=await c.updateSpace(spaceId,next=>{
        prepareCommon(next);make.n=0;
        const customerId=v.reason==='customer'?ensureCustomer(next,v.customerKey,src).id:'';
        const type=readType(next,kind,v.reason);
        const input={kind,date,accountId:v.accountId,reason:type.reason,category:type.category,categoryId:type.categoryId,customerId,counterAccountId:v.counterAccountId||'',party:v.party||'',note:v.note||'',amount};
        let x;if(existing){x=reviseVoucher(next,existing.id,input,make);x.createdAt=existing.createdAt||x.createdAt;x.editedAt=new Date().toISOString();if(c.username)x.editedBy=c.username}
        else x=postVoucher(next,input,make);
        x.soldAt=at;if(spaceId===COMMON)x.kho=cleanKho(v.kho);return x;
      });
      if(spaceId===COMMON)refreshFunds(data.cashAccounts);
      debtChanged();m.close();c.render?.();c.toast?.(existing?'Đã sửa phiếu '+existing.no:'Đã lưu phiếu và cập nhật số dư');done?.();
    }catch(err){form.querySelector('[data-error]').textContent=err.message}finally{b.disabled=false}};
}

// ---- quỹ / tài khoản ngân hàng và số dư đầu của sổ chung ----------------------------------
export async function openCommonAccounts(c,done){
  const m=modal('Quỹ và tài khoản ngân hàng · Sổ quỹ chung');
  const draw=async()=>{
    m.body.innerHTML='<p>Đang tải…</p>';
    let s;try{s=prepareCommon(structuredClone((await c.readSpace(COMMON)).data||{}))}catch(err){m.body.innerHTML=`<p class="cloud-error">${esc(err.message)}</p>`;return}
    const write=!c.readonly&&c.role==='admin'/* chỉ admin sửa quỹ, tài khoản ngân hàng */,first=id=>s.cashEntries.filter(e=>e.accountId===id).map(e=>e.date).sort()[0]||'';
    m.body.innerHTML=`<p class="muted">Một bộ quỹ cho cả xưởng. Số dư đầu: số tiền thực có tại ngày bắt đầu theo dõi; số dư các ngày sau tự tính từ phiếu thu chi. Đầu mã thu / chi: phiếu mới của quỹ lấy số tiếp theo của đầu mã đó (VD TTM000461 → TTM000462); bỏ trống thì dùng dãy PT / PC chung.</p>
    <form data-accounts><div class="commerce-table"><table class="data-table"><thead><tr><th>Quỹ / tài khoản</th><th>Ngày bắt đầu</th><th class="money">Số dư đầu (₫)</th><th title="Phiếu mới lấy số tiếp theo của đầu mã này. Bỏ trống: dãy PT / PC chung">Đầu mã thu / chi</th><th class="money">Số dư hiện tại</th><th></th></tr></thead><tbody>
    ${s.cashAccounts.map(a=>`<tr class="${a.closed?'account-closed':''}"><td><b>${esc(a.name)}</b><small>${a.type==='bank'?esc([a.bank,a.accountNumber].filter(Boolean).join(' · ')):'Tiền mặt'}${a.closed?' · đã đóng':''}</small></td>
      <td><input type="date" name="date-${esc(a.id)}" value="${esc(a.openingDate&&a.openingDate>'2000-01-01'?a.openingDate:first(a.id)||c.now())}" ${write?'':'disabled'}></td>
      <td><input name="amount-${esc(a.id)}" inputmode="numeric" data-money="signed" value="${moneyValue(Number(a.openingBalance||0))}" ${write?'':'disabled'}></td>
      <td class="prefix-cell"><input name="rp-${esc(a.id)}" value="${esc(a.receiptPrefix||'')}" placeholder="PT" maxlength="8" ${write?'':'disabled'}><input name="pp-${esc(a.id)}" value="${esc(a.paymentPrefix||'')}" placeholder="PC" maxlength="8" ${write?'':'disabled'}></td>
      <td class="money">${fmt(accountBalance(s,a.id))} ₫</td>
      <td>${write&&a.type==='bank'?`<div class="account-btns"><button type="button" class="btn mini outline" data-edit-acc="${esc(a.id)}">Sửa</button><button type="button" class="btn mini outline" data-toggle="${esc(a.id)}">${a.closed?'Mở lại':'Đóng'}</button></div>`:''}</td></tr>`).join('')}
    </tbody></table></div>${write?'<div class="modal-actions"><button class="btn primary" type="submit">Lưu số dư đầu và đầu mã</button></div>':''}</form>
    ${write?`<h3>Thêm tài khoản ngân hàng</h3><form data-add class="form-grid"><label>Tên hiển thị<input name="name" required placeholder="VD: Vietcombank"></label><label>Ngân hàng<input name="bank" required></label><label>Số tài khoản<input name="accountNumber" required></label><label>Ngày bắt đầu<input type="date" name="openingDate" value="${esc(c.now())}" required></label><label>Số dư đầu (₫)<input name="openingBalance" inputmode="numeric" data-money="signed" value="0"></label><div class="modal-actions"><button class="btn outline" type="submit">＋ Thêm tài khoản</button></div></form>`:''}
    <p class="cloud-error" data-error role="alert"></p>`;
    const fail=e=>{m.body.querySelector('[data-error]').textContent=e.message};
    const save=async(fn,msg)=>{try{const {data}=await c.updateSpace(COMMON,next=>{prepareCommon(next);fn(next)});refreshFunds(data.cashAccounts);debtChanged();c.render?.();c.toast?.(msg);done?.();draw()}catch(e){fail(e)}};
    m.body.querySelector('[data-accounts]').onsubmit=e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.currentTarget));
      save(next=>{for(const a of next.cashAccounts){if(!(('amount-'+a.id) in d))continue;const amount=parseMoney(d['amount-'+a.id],{signed:true,empty:NaN}),date=String(d['date-'+a.id]||'');
        if(!Number.isSafeInteger(amount))throw Error('Số dư đầu của '+a.name+' phải là số nguyên đồng.');if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('Ngày bắt đầu của '+a.name+' không hợp lệ.');
        const f=next.cashEntries.filter(x=>x.accountId===a.id).map(x=>x.date).sort()[0];if(f&&f<date)throw Error(`${a.name} đã có phiếu ngày ${f.split('-').reverse().join('/')}. Ngày bắt đầu phải trước hoặc bằng ngày đó.`);
        a.openingBalance=amount;a.openingDate=date;
        for(const [f,k] of [['receiptPrefix','rp-'],['paymentPrefix','pp-']]){const v=String(d[k+a.id]??'').trim().toUpperCase();if(v&&!/^[A-Z]{1,8}$/.test(v))throw Error(`Đầu mã của ${a.name} chỉ gồm chữ cái (VD: TTM, TNH).`);if(v)a[f]=v;else delete a[f]}}},'Đã lưu số dư đầu và đầu mã phiếu')};
    m.body.querySelectorAll('[data-toggle]').forEach(b=>b.onclick=()=>{const id=b.dataset.toggle,a=s.cashAccounts.find(x=>x.id===id);
      if(!a.closed){const bal=accountBalance(s,id);if(bal!==0)return fail(Error(`${a.name} còn ${fmt(bal)} ₫. Lập phiếu chuyển tiền cho số dư về 0 rồi mới đóng.`));if(!confirm(`Đóng tài khoản ${a.name}?`))return}
      save(next=>{const x=next.cashAccounts.find(y=>y.id===id);if(x.closed){delete x.closed;delete x.closedDate}else{x.closed=true;x.closedDate=c.now()}},a.closed?'Đã mở lại tài khoản':'Đã đóng tài khoản')});
    // Sửa tên hiển thị / ngân hàng / số tài khoản (admin). Phiếu cũ giữ nguyên vì phiếu ghi theo mã tài khoản.
    m.body.querySelectorAll('[data-edit-acc]').forEach(b=>b.onclick=()=>{const a=s.cashAccounts.find(x=>x.id===b.dataset.editAcc);if(!a)return;
      const row=b.closest('tr'),box=document.createElement('tr');box.className='account-edit-row';
      box.innerHTML=`<td colspan="6"><div class="form-grid account-edit"><label>Tên hiển thị<input name="name" required value="${esc(a.name)}"></label><label>Ngân hàng<input name="bank" value="${esc(a.bank||'')}"></label><label>Số tài khoản<input name="accountNumber" value="${esc(a.accountNumber||'')}"></label><div class="modal-actions"><button type="button" class="btn outline" data-cancel>Huỷ</button><button type="button" class="btn primary" data-save-acc>Lưu thông tin</button></div></div></td>`;
      row.after(box);b.disabled=true;box.querySelector('[data-cancel]').onclick=()=>{box.remove();b.disabled=false};
      box.querySelector('[data-save-acc]').onclick=()=>{const d=Object.fromEntries(['name','bank','accountNumber'].map(k=>[k,box.querySelector(`[name="${k}"]`).value])),name=String(d.name||'').trim();if(!name)return fail(Error('Nhập tên hiển thị.'));
        if(s.cashAccounts.some(x=>x.id!==a.id&&x.name.trim().toLowerCase()===name.toLowerCase()))return fail(Error('Đã có quỹ / tài khoản tên '+name+'.'));
        save(next=>{const x=next.cashAccounts.find(y=>y.id===a.id);if(!x)throw Error('Không tìm thấy tài khoản.');x.name=name;x.bank=String(d.bank||'').trim();x.accountNumber=String(d.accountNumber||'').trim()},'Đã sửa thông tin tài khoản '+name)}});
    m.body.querySelector('[data-add]')?.addEventListener('submit',e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.currentTarget)),bal=parseMoney(d.openingBalance,{signed:true});
      if(!Number.isSafeInteger(bal))return fail(Error('Số dư đầu phải là số nguyên đồng.'));
      save(next=>{next.cashAccounts.push({id:c.id('ca'),type:'bank',name:d.name.trim(),bank:d.bank.trim(),accountNumber:d.accountNumber.trim(),openingDate:d.openingDate,openingBalance:bal})},'Đã thêm tài khoản '+d.name.trim())});
  };
  draw();
}
