// Cashbook data lives in the existing locally persisted application state.
import {parseMoney,moneyValue} from './money-field.js';
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const NF_VN = new Intl.NumberFormat('vi-VN'), money = value => NF_VN.format(Number(value || 0));
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
const dateText = value => { const [y,m,d] = value.split('-'); return `${d}/${m}/${y}`; };
const startMonth = () => today().slice(0,8)+'01';
const filters = {from:startMonth(),to:today(),accountId:'all'};

export function initializeCashbook(state) {
  state.cashAccounts ??= [{id:'cash-main',type:'cash',name:'Quỹ tiền mặt',bank:'',accountNumber:'',openingBalance:0,openingDate:'2000-01-01'}];
  state.cashVouchers ??= [];
  state.cashEntries ??= [];
}

export function accountBalance(state, accountId, beforeDate) {
  const account = state.cashAccounts.find(a => a.id === accountId);
  if (!account) return 0;
  let balance = Number(account.openingBalance || 0);
  for (const entry of state.cashEntries) {
    if (entry.accountId === accountId && (!beforeDate || entry.date < beforeDate)) balance += Number(entry.amount);
  }
  return balance;
}

export function dailyBalances(state, accountId, from, to) {
  if (!from || !to || from > to) return [];
  const entries = state.cashEntries.filter(e => e.accountId === accountId && e.date >= from && e.date <= to);
  const byDate = new Map();
  for (const entry of entries) {
    const row = byDate.get(entry.date) || {date:entry.date,receipts:0,payments:0};
    if (entry.amount > 0) row.receipts += Number(entry.amount);
    else row.payments += -Number(entry.amount);
    byDate.set(entry.date,row);
  }
  let opening = accountBalance(state,accountId,from);
  const days = [];
  for (let date = from; date <= to;) {
    const row = byDate.get(date) || {date,receipts:0,payments:0};
    days.push({...row,opening,closing:opening+row.receipts-row.payments});
    opening = days.at(-1).closing;
    const next = new Date(`${date}T12:00:00Z`); next.setUTCDate(next.getUTCDate()+1);
    date = next.toISOString().slice(0,10);
  }
  return days;
}

// Tên loại phiếu thu / chi (dùng chung mọi màn hình), theo cách gọi của KiotViet.
export const CASH_REASONS = {customer:'Thu của khách',other_income:'Thu nhập khác',transfer_in:'Thu chuyển tiền từ quỹ khác',supplier:'Chi trả nhà cung cấp',other_expense:'Chi phí khác',transfer_out:'Chi chuyển tiền sang quỹ khác'};
export const CASH_KINDS = {receipt:['customer','other_income','transfer_in'],payment:['supplier','other_expense','transfer_out']};
// Loại thu / chi do người dùng tạo (cashCategories ở sổ chung: {id, kind, name}). Phiếu của loại đó ghi
// như Thu nhập khác / Chi phí khác, thêm category (tên) và categoryId để hiện đúng tên loại.
export const reasonLabel = v => v?.category || CASH_REASONS[v?.reason] || v?.reason || '';
export const typeValue = v => v?.categoryId ? 'cat:' + v.categoryId : v?.reason || '';
export function typeOptions(state, kind) {
  return [...CASH_KINDS[kind].map(k => ({value:k,label:CASH_REASONS[k]})), ...(state.cashCategories || []).filter(x => x.kind === kind && !x.hidden).map(x => ({value:'cat:' + x.id,label:x.name}))];
}
export function readType(state, kind, value) {
  if (!String(value).startsWith('cat:')) return {reason:value,category:'',categoryId:''};
  const cat = (state.cashCategories || []).find(x => 'cat:' + x.id === value && x.kind === kind);
  if (!cat) throw Error('Không tìm thấy loại ' + (kind === 'receipt' ? 'thu' : 'chi') + ' đã chọn.');
  return {reason:kind === 'receipt' ? 'other_income' : 'other_expense',category:cat.name,categoryId:cat.id};
}
export function addCashCategory(state, kind, name) {
  const n = String(name || '').trim().replace(/\s+/g, ' ');
  if (n.length < 2) throw Error('Nhập tên loại (ít nhất 2 ký tự).');
  const fold = x => x.toLocaleLowerCase('vi');
  if ([...CASH_KINDS[kind].map(k => CASH_REASONS[k]), ...(state.cashCategories || []).filter(x => x.kind === kind).map(x => x.name)].some(x => fold(x) === fold(n))) throw Error(`Loại "${n}" đã có.`);
  const cat = {id:'cat-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),kind,name:n,createdAt:new Date().toISOString()};
  (state.cashCategories ??= []).push(cat);
  return cat;
}

const usedVoucherNos = state => [...(state.cashVouchers || []).map(v => v.no), ...(state.deletedDocs || []).flatMap(d => [d.kind === 'cash_voucher' ? d.docNo : '', d.receipt?.no || ''])].filter(Boolean);

// Số phiếu thu/chi tiếp theo. Không cấp lại số của phiếu đã xoá (deletedDocs) để số đã xoá "mất luôn".
//  - Quỹ có đầu mã riêng (receiptPrefix / paymentPrefix, VD tiền mặt TTM, ngân hàng TNH như KiotViet):
//    số = số lớn nhất đang có của đầu mã đó + 1, giữ độ dài (TNH001241 → TNH001242). Tiền thu trên hoá
//    đơn (invoice) dùng đầu mã + "HD" (TNHHD003628 → TNHHD003629).
//  - Quỹ chưa có đầu mã: dãy PT / PC dùng chung như trước.
export function nextVoucherNo(state, kind, {accountId = '', invoice = false} = {}) {
  const used = usedVoucherNos(state);
  const account = (state.cashAccounts || []).find(a => a.id === accountId);
  const prefix = String((kind === 'receipt' ? account?.receiptPrefix : account?.paymentPrefix) || '').trim().toUpperCase();
  if (prefix) {
    const head = prefix + (invoice ? 'HD' : ''), re = new RegExp('^' + head.replace(/[^A-Z0-9]/g, '\\$&') + '(\\d+)$');
    let top = 0, width = 6;
    for (const no of used) { const m = re.exec(no); if (m && Number(m[1]) >= top) { top = Number(m[1]); width = m[1].length; } }
    return head + String(top + 1).padStart(width, '0');
  }
  const plain = used.filter(no => /^(?:PT|PC)\d+$/.test(no));
  const top = Math.max(Number(state.periodClose?.floors?.CV || 0) + plain.length, ...plain.map(no => Number(no.slice(2))));
  return `${kind === 'receipt' ? 'PT' : 'PC'}${String(top + 1).padStart(5, '0')}`;
}

// Số phiếu nhập tay (VD giữ mã KiotViet): không trùng phiếu đang có hoặc đã xoá.
export function checkVoucherNo(state, no) {
  const v = String(no || '').trim().toUpperCase();
  if (!/^[A-Z0-9_.\-\/]{2,30}$/.test(v)) throw Error('Mã phiếu chỉ gồm chữ, số (VD: TNH001242).');
  if (usedVoucherNos(state).some(x => String(x).toUpperCase() === v)) throw Error(`Mã phiếu ${v} đã có trong sổ.`);
  return v;
}

// Ghi một phiếu. Chuyển quỹ (transfer_in / transfer_out): ghi phiếu ở quỹ đang lập và tự tạo phiếu
// đối ứng ở quỹ kia (thu chuyển quỹ ↔ chi chuyển quỹ), hai phiếu trỏ nhau qua pairId. Mỗi phiếu chỉ ghi
// tiền của quỹ mình. input.no: mã phiếu nhập tay (bỏ trống = tự cấp); input.invoice: tiền thu trên hoá đơn.
export function postVoucher(state, input, makeId) {
  const {kind,date,accountId,reason,customerId='',counterAccountId='',party='',note=''} = input;
  const amount = typeof input.amount === 'number' ? input.amount : parseMoney(input.amount, {empty:NaN});
  if (!['receipt','payment'].includes(kind) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isSafeInteger(amount) || amount <= 0) throw Error('Nhập ngày và số tiền hợp lệ, lớn hơn 0.');
  if (!state.cashAccounts.some(a => a.id === accountId)) throw Error('Vui lòng chọn quỹ hoặc tài khoản hợp lệ.');
  if ([accountId,counterAccountId].some(id => state.cashAccounts.find(a => a.id === id)?.closed)) throw Error('Tài khoản đã đóng. Mở lại tài khoản trong Sổ quỹ trước khi ghi tiền vào.');
  if (!CASH_KINDS[kind].includes(reason)) throw Error('Loại thu/chi không hợp lệ.');
  const transfer = reason === 'transfer_in' || reason === 'transfer_out';
  if (transfer && (counterAccountId === accountId || !state.cashAccounts.some(a => a.id === counterAccountId))) throw Error(reason === 'transfer_in' ? 'Chọn quỹ chuyển tiền đi (khác quỹ nhận).' : 'Chọn quỹ nhận tiền (khác quỹ chi).');
  if (reason === 'customer' && !state.customers.some(c => c.id === customerId)) throw Error('Vui lòng chọn khách hàng.');
  if (reason === 'supplier' && !party.trim()) throw Error('Vui lòng nhập tên nhà cung cấp.');
  const no = input.no ? checkVoucherNo(state, input.no) : nextVoucherNo(state,kind,{accountId,invoice:!!input.invoice});
  const voucher = {id:makeId('cv'),createdAt:new Date().toISOString(),no,kind,date,accountId,reason,amount,customerId:reason === 'customer' ? customerId : '',counterAccountId:transfer ? counterAccountId : '',party:party.trim(),note:note.trim()};
  if (input.category && (reason === 'other_income' || reason === 'other_expense')) Object.assign(voucher, {category:String(input.category),categoryId:String(input.categoryId || '')});
  state.cashVouchers.push(voucher);
  state.cashEntries.push({id:makeId('ce'),voucherId:voucher.id,accountId,date,amount:kind === 'receipt' ? amount : -amount});
  if (reason === 'customer') state.ledger.push({id:makeId('ledger'),customerId,orderId:voucher.id,orderNo:voucher.no,date,amount:-amount,type:'customer_payment',description:`Thu tiền khách hàng ${voucher.no}`});
  if (transfer) {
    const other = kind === 'receipt' ? 'payment' : 'receipt';
    const pair = {...voucher,id:makeId('cv'),no:input.pairNo || nextVoucherNo(state,other,{accountId:counterAccountId}),kind:other,reason:other === 'receipt' ? 'transfer_in' : 'transfer_out',accountId:counterAccountId,counterAccountId:accountId,pairId:voucher.id,autoPair:true};
    voucher.pairId = pair.id;
    state.cashVouchers.push(pair);
    state.cashEntries.push({id:makeId('ce'),voucherId:pair.id,accountId:counterAccountId,date,amount:other === 'receipt' ? amount : -amount});
  }
  return voucher;
}

const accountName = (state,id) => state.cashAccounts.find(a => a.id === id)?.name || '—';
const reasonName = reason => CASH_REASONS[reason] || reason;
const selectAccount = (state,selected='') => state.cashAccounts.filter(a => !a.closed || a.id === selected).map(a => `<option value="${esc(a.id)}" ${a.id===selected?'selected':''}>${esc(a.name)}</option>`).join('');

export function cashbookPage(state) {
  const accounts = filters.accountId === 'all' ? state.cashAccounts : state.cashAccounts.filter(a => a.id === filters.accountId);
  const vouchers = state.cashVouchers.filter(v => v.date >= filters.from && v.date <= filters.to && (filters.accountId === 'all' || v.accountId === filters.accountId || v.counterAccountId === filters.accountId)).sort((a,b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no));
  const balances = accounts.map(a => ({a,opening:accountBalance(state,a.id,filters.from),closing:accountBalance(state,a.id,undefined)-state.cashEntries.filter(e => e.accountId===a.id && e.date>filters.to).reduce((s,e)=>s+Number(e.amount),0)}));
  return `<section class="page"><div class="page-head"><div><h1>Sổ quỹ</h1><p>Tiền mặt và tiền gửi ngân hàng · theo dõi thu, chi, số dư từng ngày</p></div><div class="page-actions"><button class="btn outline" id="cash-opening">Số dư đầu kỳ</button><button class="btn outline" id="cash-add-bank">Tài khoản ngân hàng</button><button class="btn outline" data-cash-new="payment">＋ Phiếu chi</button><button class="btn primary" data-cash-new="receipt">＋ Phiếu thu</button></div></div>
    <div class="filters"><select id="cash-preset" class="select-control compact"><option value="custom">Tự chọn</option><option value="month">Tháng này</option><option value="quarter">Quý này</option></select><input id="cash-from" type="date" value="${filters.from}" class="select-control compact"><span>đến</span><input id="cash-to" type="date" value="${filters.to}" class="select-control compact"><select id="cash-account" class="select-control compact"><option value="all">Tất cả quỹ / tài khoản</option>${state.cashAccounts.map(a=>`<option value="${esc(a.id)}" ${filters.accountId===a.id?'selected':''}>${esc(a.name)}${a.closed?' (đã đóng)':''}</option>`).join('')}</select><button class="btn primary" id="cash-apply">Lọc</button></div>
    <div class="cash-cards">${balances.map(({a,opening,closing})=>`<article class="cash-card"><span class="chip">${a.type==='cash'?'Tiền mặt':'Ngân hàng'}</span><h3>${esc(a.name)}</h3>${a.type==='bank'?`<small>${esc(a.bank)} · ${esc(a.accountNumber)}</small>`:''}<div class="cash-card-values"><span>Đầu kỳ <b>${money(opening)} ₫</b></span><span>Cuối kỳ <b>${money(closing)} ₫</b></span></div></article>`).join('')}</div>
    <h2 class="cash-section-title">Số dư theo ngày <small>(chỉ ngày có thu chi)</small></h2><div class="data-card"><table class="data-table cash-daily-table"><thead><tr><th>Ngày</th><th>Quỹ / tài khoản</th><th class="money">Tồn đầu</th><th class="money">Tổng thu</th><th class="money">Tổng chi</th><th class="money">Tồn cuối</th></tr></thead><tbody>${accounts.flatMap(a=>dailyBalances(state,a.id,filters.from,filters.to).filter(row=>row.receipts||row.payments).map(row=>`<tr><td>${dateText(row.date)}</td><td>${esc(a.name)}</td><td class="money">${money(row.opening)}</td><td class="money paid">${row.receipts?`+${money(row.receipts)}`:'—'}</td><td class="money debt">${row.payments?`−${money(row.payments)}`:'—'}</td><td class="money"><strong>${money(row.closing)}</strong></td></tr>`)).join('')||`<tr><td colspan="6">${accounts.length?'Không có thu chi trong khoảng ngày này.':'Chưa có tài khoản.'}</td></tr>`}</tbody></table></div>
    <h2 class="cash-section-title">Phiếu thu / chi</h2><div class="data-card"><table class="data-table cash-voucher-table"><thead><tr><th>Ngày</th><th>Chứng từ</th><th>Loại</th><th>Lý do</th><th>Quỹ / tài khoản</th><th class="money">Số tiền</th><th></th></tr></thead><tbody>${vouchers.map(v=>{const off=v.status==='cancelled';return `<tr class="${off?'voucher-cancelled':''}"><td>${dateText(v.date)}</td><td><button class="link-btn" data-cash-detail="${esc(v.id)}">${esc(v.no)}</button></td><td><span class="chip">${v.kind==='receipt'?'Phiếu thu':'Phiếu chi'}</span>${off?' <span class="chip cancelled-badge" title="'+esc(v.cancelReason||'')+'">Đã huỷ</span>':''}</td><td>${reasonName(v.reason)}</td><td>${esc(accountName(state,v.accountId))}${v.counterAccountId?` ↔ ${esc(accountName(state,v.counterAccountId))}`:''}</td><td class="money ${v.kind==='receipt'?'paid':'debt'}">${v.kind==='receipt'?'+':'−'}${money(v.amount)} ₫</td><td class="row-actions">${off?'':`<button type="button" class="btn mini outline" data-cash-edit="${esc(v.id)}">Sửa</button>`}${v.saleOrderId?'':`${off?'':`<button type="button" class="btn mini outline danger-btn" data-cash-cancel="${esc(v.id)}">Huỷ</button>`}<button type="button" class="btn mini outline danger-btn" data-cash-delete="${esc(v.id)}">Xoá</button>`}</td></tr>`}).join('')||'<tr><td colspan="7">Chưa có phiếu trong khoảng ngày.</td></tr>'}</tbody></table></div></section>`;
}

function openModal(title,body,onSubmit) {
  document.querySelector('#cash-modal-title').textContent=title;
  const form=document.querySelector('#cash-form'); form.innerHTML=body; form.onsubmit=onSubmit;
  document.querySelector('#cash-modal').classList.remove('hidden');
  document.querySelectorAll('[data-close-cash]').forEach(b=>b.onclick=()=>document.querySelector('#cash-modal').classList.add('hidden'));
}
function closeModal() { document.querySelector('#cash-modal').classList.add('hidden'); }
const vnNow=()=>new Date(Date.now()+7*3600e3).toISOString().slice(0,16);
// Thời gian đã lưu của phiếu (giờ Việt Nam); phiếu cũ chưa có giờ thì lấy 08:00 của ngày ghi sổ.
const vnLocalOf=v=>{const t=Date.parse(v.soldAt||v.createdAt||'');const l=Number.isNaN(t)?'':new Date(t+7*3600e3).toISOString().slice(0,16);return l&&l.slice(0,10)===v.date?l:v.date+'T08:00'};
function voucherForm(state,kind,ctx,existing=null) {
  const isReceipt=kind==='receipt';
  const identifiers=[];let cursor=0;
  const stableId=prefix=>identifiers[cursor]||(identifiers[cursor]=ctx.id(prefix));
  const reasons=isReceipt?[['customer','Thu tiền khách hàng'],['other_income','Thu nhập khác'],['transfer_in','Nhận tiền từ tài khoản khác']]:[['supplier','Trả nhà cung cấp'],['other_expense','Chi phí khác'],['transfer_out','Chuyển tiền sang tài khoản khác']];
  openModal(isReceipt?'Tạo phiếu thu':'Tạo phiếu chi',`<div class="form-grid"><label>Thời gian<input type="datetime-local" name="at" value="${vnNow()}" required></label><label>Số tiền (₫)<input type="text" inputmode="numeric" data-money name="amount" placeholder="Ví dụ: 600.000" required></label><label>Quỹ / tài khoản<select name="accountId" required>${selectAccount(state)}</select></label><label>Lý do<select name="reason">${reasons.map(([value,label])=>`<option value="${value}">${label}</option>`).join('')}</select></label></div><div id="cash-reason-fields"></div><label>Ghi chú<textarea name="note" placeholder="Có thể bỏ trống"></textarea></label><div class="modal-actions"><button type="button" class="btn secondary" data-close-cash>Đóng</button><button class="btn primary">Lưu ${isReceipt?'phiếu thu':'phiếu chi'}</button></div>`,event=>{
    event.preventDefault();const form=event.currentTarget;
    if(form.dataset.saving==='1')return;
    const data=Object.fromEntries(new FormData(form)),next=structuredClone(ctx.getState());cursor=0;
    // Thời gian lập phiếu (giờ Việt Nam): ngày ghi sổ = phần ngày; giờ lưu vào soldAt.
    const at=String(data.at||'');delete data.at;if(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at))data.date=at.slice(0,10);
    const makeId=prefix=>{const value=stableId(prefix);cursor++;return value};
    const button=form.querySelector('.modal-actions .primary');form.dataset.saving='1';button.disabled=true;button.textContent='Đang lưu…';
    void(async()=>{
      try {if(existing)reviseVoucher(next,existing.id,{...data,kind},makeId);else if(!identifiers[0]||!next.cashVouchers.some(v=>v.id===identifiers[0]))postVoucher(next,{...data,kind},makeId);
        if(data.date){const mine=next.cashVouchers.find(v=>v.id===(existing?.id||identifiers[0]));if(mine)for(const v of next.cashVouchers.filter(v=>v.id===mine.id||v.id===mine.pairId))v.soldAt=at+':00+07:00'}
        await ctx.commit(next);closeModal();ctx.render();ctx.toast('Đã lưu phiếu quỹ và cập nhật số dư');}
      catch(error) {let message=form.querySelector('[data-save-error]');if(!message){message=document.createElement('p');message.dataset.saveError='1';message.className='customer-import-error';message.setAttribute('role','alert');form.querySelector('.modal-actions').before(message)}message.textContent=error.message;}
      finally {delete form.dataset.saving;button.disabled=false;button.textContent=isReceipt?'Lưu phiếu thu':'Lưu phiếu chi';}
    })();
  });
  const form=document.querySelector('#cash-form'),reason=form.querySelector('[name="reason"]');
  const update=()=>{const target=form.querySelector('#cash-reason-fields'); target.innerHTML=reason.value==='customer'?`<label>Khách hàng<select name="customerId" required>${state.customers.map(c=>`<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></label>`:reason.value==='supplier'?'<label>Nhà cung cấp<input name="party" required placeholder="Tên nhà cung cấp"></label>':reason.value==='transfer_in'||reason.value==='transfer_out'?`<label>${reason.value==='transfer_in'?'Tài khoản chuyển đi':'Tài khoản nhận chuyển'}<select name="counterAccountId" required>${selectAccount(state)}</select></label>`:'<label>Đối tượng / diễn giải<input name="party" placeholder="Có thể bỏ trống"></label>';};
  reason.onchange=update;update();form.querySelectorAll('[data-close-cash]').forEach(b=>b.onclick=closeModal);
  if(existing){document.querySelector('#cash-modal-title').textContent='Sửa '+existing.no;form.elements.at.value=vnLocalOf(existing);for(const key of ['amount','accountId','reason','note'])form.elements[key].value=key==='amount'?moneyValue(existing.amount):existing[key]||'';update();for(const key of ['customerId','counterAccountId','party'])if(form.elements[key])form.elements[key].value=existing[key]||'';}
}

export function reviseVoucher(state,voucherId,input,makeId){
  const old=state.cashVouchers.find(v=>v.id===voucherId);
  if(!old)throw Error('Không tìm thấy phiếu.');
  if(old.saleOrderId)throw Error('Hãy sửa đơn bán liên kết để cập nhật phiếu thu này.');
  if(old.status==='cancelled')throw Error('Phiếu '+old.no+' đã huỷ, không sửa được.');
  const oldPair=old.pairId?state.cashVouchers.find(v=>v.id===old.pairId):null,gone=new Set([voucherId,oldPair?.id].filter(Boolean));
  const next=structuredClone(state);
  next.cashVouchers=next.cashVouchers.filter(v=>!gone.has(v.id));
  next.cashEntries=next.cashEntries.filter(e=>!gone.has(e.voucherId));
  next.ledger=next.ledger.filter(e=>!gone.has(e.orderId));
  // Giữ id và số phiếu cũ (cả phiếu chuyển quỹ đối ứng).
  let cv=0;const make=prefix=>prefix==='cv'?(cv++===0?voucherId:oldPair?.id||makeId(prefix)):makeId(prefix);
  const updated=postVoucher(next,{...input,kind:old.kind,no:'',pairNo:oldPair?.no||''},make);updated.no=old.no;
  for(const keep of ['soldAt','kho','createdAt','createdBy','handler','method','partyType','partyId','inResult','importSource','importBatch','kvType'])if(old[keep]!==undefined&&updated[keep]===undefined)updated[keep]=old[keep];
  const pair=updated.pairId?next.cashVouchers.find(v=>v.id===updated.pairId):null;
  if(pair){for(const keep of ['soldAt','kho'])if(updated[keep]!==undefined)pair[keep]=updated[keep]}
  if(oldPair&&!pair)(next.deletedDocs??=[]).push({id:'deleted-'+oldPair.id+'-'+Date.now(),kind:'cash_voucher',docNo:oldPair.no,date:oldPair.date,customerId:'',total:Number(oldPair.amount||0),reason:`Phiếu ${old.no} không còn là chuyển quỹ`,by:'',at:new Date().toISOString(),data:structuredClone(oldPair)});
  for(const entry of next.ledger)if(entry.orderId===voucherId){entry.orderNo=old.no;entry.description='Thu tiền khách hàng '+old.no}
  Object.assign(state,next);return updated;
}

export function bindCashbook(state,ctx) {
  // Opening balances: needed when moving from another app (cash fund had no way to set it).
  const opening=document.querySelector('#cash-opening');
  if(opening){opening.hidden=ctx.readonly;opening.onclick=()=>{if(ctx.readonly)return;const accounts=ctx.getState().cashAccounts;
    openModal('Số dư đầu kỳ của quỹ / tài khoản',`<p>Nhập số tiền thực có tại ngày bắt đầu dùng app (ngày chốt số liệu từ phần mềm cũ). Các phiếu thu chi đã ghi không bị sửa; số dư các ngày sau tự tính lại.</p><div class="opening-balance-list">${accounts.map(a=>`<fieldset class="form-grid"><legend>${esc(a.name)}${a.type==='bank'?` · ${esc(a.bank)} ${esc(a.accountNumber)}`:''}</legend><label>Ngày bắt đầu theo dõi<input type="date" name="date-${esc(a.id)}" value="${esc(a.openingDate&&a.openingDate>'2000-01-01'?a.openingDate:(ctx.getState().cashEntries.filter(e=>e.accountId===a.id).map(e=>e.date).sort()[0]||today()))}" required></label><label>Số dư đầu (₫)<input type="text" inputmode="numeric" data-money="signed" name="amount-${esc(a.id)}" value="${moneyValue(Number(a.openingBalance||0))}" required></label></fieldset>`).join('')}</div><p data-opening-error class="cloud-error" role="alert"></p><div class="modal-actions"><button type="button" class="btn secondary" data-close-cash>Đóng</button><button class="btn primary">Lưu số dư đầu</button></div>`,async event=>{
      event.preventDefault();const form=event.currentTarget,data=Object.fromEntries(new FormData(form)),button=form.querySelector('.modal-actions .primary');
      try{
        const next=structuredClone(ctx.getState());
        for(const a of next.cashAccounts){const amount=parseMoney(data['amount-'+a.id],{signed:true,empty:NaN}),date=String(data['date-'+a.id]||'');if(!Number.isSafeInteger(amount))throw Error('Số dư đầu của '+a.name+' phải là số nguyên đồng.');if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('Ngày bắt đầu của '+a.name+' không hợp lệ.');const first=next.cashEntries.filter(e=>e.accountId===a.id).map(e=>e.date).sort()[0];if(first&&first<date)throw Error(a.name+' đã có phiếu ngày '+first.split('-').reverse().join('/')+'. Ngày bắt đầu theo dõi phải trước hoặc bằng ngày đó.');a.openingBalance=amount;a.openingDate=date}
        button.disabled=true;await ctx.commit(next);closeModal();ctx.render();ctx.toast('Đã lưu số dư đầu kỳ');
      }catch(error){form.querySelector('[data-opening-error]').textContent=error.message;button.disabled=false}
    })}}
  document.querySelector('#cash-apply').onclick=()=>{const from=document.querySelector('#cash-from').value,to=document.querySelector('#cash-to').value;if(from>to)return ctx.toast('Ngày bắt đầu phải trước ngày kết thúc');filters.from=from;filters.to=to;filters.accountId=document.querySelector('#cash-account').value;ctx.render();};
  document.querySelector('#cash-preset').onchange=event=>{if(event.target.value==='month')filters.from=startMonth();if(event.target.value==='quarter'){const d=new Date(),m=Math.floor(d.getMonth()/3)*3;filters.from=`${d.getFullYear()}-${String(m+1).padStart(2,'0')}-01`;}if(event.target.value!=='custom'){filters.to=today();ctx.render();}};
  document.querySelectorAll('[data-cash-new]').forEach(b=>b.onclick=()=>voucherForm(state,b.dataset.cashNew,ctx));
  document.querySelectorAll('[data-cash-cancel]').forEach(b=>{b.hidden=ctx.readonly||!ctx.cancelCash;b.onclick=()=>ctx.cancelCash?.(b.dataset.cashCancel)});
  document.querySelectorAll('[data-cash-delete]').forEach(b=>{b.hidden=ctx.readonly||!ctx.deleteCash;b.onclick=()=>ctx.deleteCash?.(b.dataset.cashDelete)});
  document.querySelectorAll('[data-cash-edit]').forEach(b=>{b.hidden=ctx.readonly;b.onclick=()=>{if(ctx.readonly)return;const voucher=ctx.getState().cashVouchers.find(v=>v.id===b.dataset.cashEdit);if(voucher.saleOrderId)ctx.editSale(voucher.saleOrderId);else voucherForm(ctx.getState(),voucher.kind,ctx,voucher)}});
  const addBank=()=>openModal('Thêm tài khoản ngân hàng',`<div class="form-grid"><label>Tên hiển thị<input name="name" placeholder="VD: Tài khoản Vietcombank" required></label><label>Ngân hàng<input name="bank" required></label><label>Số tài khoản<input name="accountNumber" required></label><label>Ngày bắt đầu theo dõi<input name="openingDate" type="date" value="${ctx.now()}" required></label><label>Số dư đầu (₫)<input name="openingBalance" type="text" inputmode="numeric" data-money="signed" value="0" required></label></div><div class="modal-actions"><button type="button" class="btn secondary" data-close-cash>Đóng</button><button class="btn primary">Thêm tài khoản</button></div>`,event=>{event.preventDefault();const d=Object.fromEntries(new FormData(event.currentTarget));if(!Number.isSafeInteger(parseMoney(d.openingBalance,{signed:true,empty:NaN})))return ctx.toast('Số dư đầu phải là số nguyên');state.cashAccounts.push({id:ctx.id('ca'),type:'bank',name:d.name.trim(),bank:d.bank.trim(),accountNumber:d.accountNumber.trim(),openingDate:d.openingDate,openingBalance:parseMoney(d.openingBalance,{signed:true})});ctx.save();closeModal();ctx.render();ctx.toast('Đã thêm tài khoản ngân hàng');});
  // Bank accounts: list with balance; close (balance 0, can reopen) or delete (never used).
  const accountUsed=(s,id)=>!!s.cashAccounts.find(a=>a.id===id)?.archivedUse||s.cashEntries.some(e=>e.accountId===id)||s.cashVouchers.some(v=>v.accountId===id||v.counterAccountId===id)||(s.orders||[]).some(o=>o.accountId===id);
  const openAccounts=()=>{const s=ctx.getState();
    openModal('Tài khoản ngân hàng',`<div class="commerce-table"><table class="data-table account-table"><thead><tr><th>Tên</th><th>Ngân hàng · Số TK</th><th class="money">Số dư hiện tại</th><th>Trạng thái</th><th></th></tr></thead><tbody>${s.cashAccounts.map(a=>`<tr class="${a.closed?'account-closed':''}"><td><b>${esc(a.name)}</b></td><td>${a.type==='bank'?`${esc(a.bank)} · ${esc(a.accountNumber)}`:'Tiền mặt'}</td><td class="money">${money(accountBalance(s,a.id))} ₫</td><td>${a.type!=='bank'?'<span class="chip">Quỹ mặc định</span>':a.closed?`<span class="chip">Đã đóng${a.closedDate?' '+dateText(a.closedDate):''}</span>`:'<span class="chip">Đang dùng</span>'}</td><td class="row-actions">${a.type!=='bank'||ctx.readonly?'':`${a.closed?`<button type="button" class="btn mini outline" data-account-reopen="${esc(a.id)}">Mở lại</button>`:`<button type="button" class="btn mini outline" data-account-close="${esc(a.id)}">Đóng</button>`}<button type="button" class="btn mini outline danger" data-account-delete="${esc(a.id)}">Xoá</button>`}</td></tr>`).join('')}</tbody></table></div><p class="account-help"><b>Đóng</b>: chỉ khi số dư bằng 0; tài khoản ẩn khỏi các ô chọn nhưng lịch sử vẫn giữ, có thể mở lại. <b>Xoá</b>: chỉ với tài khoản chưa từng có phiếu thu chi hoặc đơn bán.</p><p data-account-error class="cloud-error" role="alert"></p><div class="modal-actions"><button type="button" class="btn secondary" data-close-cash>Đóng cửa sổ</button>${ctx.readonly?'':'<button type="button" class="btn primary" data-account-add>＋ Thêm tài khoản ngân hàng</button>'}</div>`,event=>event.preventDefault());
    const form=document.querySelector('#cash-form'),fail=m=>{form.querySelector('[data-account-error]').textContent=m};
    // Chỉ admin thêm / đóng / mở lại / xoá tài khoản ngân hàng; người khác chỉ xem.
    if(ctx.role!=='admin')form.querySelectorAll('[data-account-add],[data-account-close],[data-account-reopen],[data-account-delete]').forEach(b=>b.remove());
    form.querySelector('[data-account-add]')?.addEventListener('click',addBank);
    const change=async(id,fn,done)=>{try{const next=structuredClone(ctx.getState()),a=next.cashAccounts.find(x=>x.id===id);if(!a||a.type!=='bank')throw Error('Không tìm thấy tài khoản.');fn(next,a);for(const d of next.drafts||[])if(d.accountId===id&&(a.closed||!next.cashAccounts.includes(a)))d.accountId='';await ctx.commit(next);ctx.render();openAccounts();ctx.toast(done)}catch(error){fail(error.message)}};
    form.querySelectorAll('[data-account-close]').forEach(b=>b.onclick=()=>{const a=ctx.getState().cashAccounts.find(x=>x.id===b.dataset.accountClose),bal=accountBalance(ctx.getState(),a.id);if(bal!==0)return fail(`${a.name} còn ${money(bal)} ₫. Lập phiếu chuyển tiền sang quỹ khác cho số dư về 0 rồi mới đóng.`);if(!confirm(`Đóng tài khoản ${a.name}? Tài khoản sẽ không hiện khi lập phiếu hoặc bán hàng; lịch sử vẫn giữ.`))return;change(a.id,(n,x)=>{x.closed=true;x.closedDate=today()},'Đã đóng tài khoản '+a.name)});
    form.querySelectorAll('[data-account-reopen]').forEach(b=>b.onclick=()=>change(b.dataset.accountReopen,(n,x)=>{delete x.closed;delete x.closedDate},'Đã mở lại tài khoản'));
    form.querySelectorAll('[data-account-delete]').forEach(b=>b.onclick=()=>{const s=ctx.getState(),a=s.cashAccounts.find(x=>x.id===b.dataset.accountDelete);if(accountUsed(s,a.id))return fail(`${a.name} đã có phiếu thu chi hoặc đơn bán nên không xoá được (để giữ lịch sử). Hãy dùng "Đóng".`);if(Number(a.openingBalance||0)!==0)return fail(`${a.name} có số dư đầu ${money(a.openingBalance)} ₫. Đặt số dư đầu về 0 hoặc dùng "Đóng".`);if(!confirm(`Xoá hẳn tài khoản ${a.name}?`))return;change(a.id,n=>{n.cashAccounts=n.cashAccounts.filter(x=>x.id!==a.id)},'Đã xoá tài khoản '+a.name)});
  };
  document.querySelector('#cash-add-bank').onclick=openAccounts;
  document.querySelectorAll('[data-cash-detail]').forEach(b=>b.onclick=()=>{const v=state.cashVouchers.find(x=>x.id===b.dataset.cashDetail);if(!v)return;openModal(`Chi tiết ${v.no}`,`<div class="detail-grid"><span><b>Ngày:</b> ${dateText(v.date)}</span><span><b>Loại:</b> ${v.kind==='receipt'?'Phiếu thu':'Phiếu chi'}</span><span><b>Lý do:</b> ${reasonName(v.reason)}</span><span><b>Quỹ / tài khoản:</b> ${esc(accountName(state,v.accountId))}</span>${v.counterAccountId?`<span><b>Tài khoản đối ứng:</b> ${esc(accountName(state,v.counterAccountId))}</span>`:''}${v.customerId?`<span><b>Khách hàng:</b> ${esc(state.customers.find(c=>c.id===v.customerId)?.name)}</span>`:''}${v.party?`<span><b>Đối tượng:</b> ${esc(v.party)}</span>`:''}<span><b>Số tiền:</b> ${money(v.amount)} ₫</span>${v.status==='cancelled'?`<span><b>Trạng thái:</b> Đã huỷ${v.cancelReason?' · '+esc(v.cancelReason):''}</span>`:''}</div><p>${esc(v.note)}</p><div class="modal-actions"><button type="button" class="btn secondary" data-close-cash>Đóng</button></div>`,event=>event.preventDefault());document.querySelector('#cash-form [data-close-cash]').onclick=closeModal;});
}
