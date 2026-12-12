// Chi tiết một chứng từ, mở từ popup công nợ (và từ Nhập/Chi tiết khác): đầy đủ thông tin,
// bảng dòng hàng, và nút Sửa đúng loại chứng từ. Module này chỉ hiển thị và gọi lại các
// hành động truyền vào qua `actions`; không tự ghi dữ liệu.
import {CASH_REASONS} from './cashbook.js';
import {modal} from './compact-ui.js';
import {esc,docTime} from './workspace-redesign.js';
import {isPurchase,purchaseTotals,lineAmount,statusText} from './purchase-doc.js';
import {isAnchor,anchorText,ANCHOR_LABEL} from './debt-anchor.js';
import {isCancelled} from './cash-cancel.js';
import {khoName} from './kho-tag.js';
import {creatorTag} from './doc-creator.js';
import {countedBalance} from './warehouse.js';

const NF_VN=new Intl.NumberFormat('vi-VN'),fmt=n=>NF_VN.format(Math.round(Number(n||0)));
const dmy=d=>/^\d{4}-\d{2}-\d{2}$/.test(String(d||''))?`${d.slice(8,10)}/${d.slice(5,7)}/${d.slice(0,4)}`:'';
const CASH_REASON=CASH_REASONS;
const TYPE={sale:'Bán hàng',return:'Trả hàng',receipt:'Nhập hàng',issue:'Xuất kho',cash:'Thu / Chi',debt:'Điều chỉnh công nợ',offset:'Bù trừ công nợ',supplier_adjust:'Điều chỉnh công nợ NCC',supplier_discount:'Chiết khấu thanh toán NCC'};

// Which kind of record this is and which actions it can take.
export function documentKind(s,id){
  const order=s.orders.find(o=>o.id===id);if(order)return {kind:'sale',record:order};
  const doc=s.inventoryDocs.find(d=>d.id===id);if(doc)return {kind:doc.returnOrderId||doc.returnSource?'return':doc.type==='receipt'?'receipt':'issue',record:doc};
  const adj=(s.debtAdjustments||[]).find(d=>d.id===id);if(adj)return {kind:'debt',record:adj};
  const v=(s.cashVouchers||[]).find(x=>x.id===id);if(v)return {kind:'cash',record:v};
  const e=(s.supplierEntries||[]).find(x=>x.id===id);if(e)return {kind:e.type==='offset'?'offset':'supplier_adjust',record:e};
  return null;
}

// Điện thoại: hoá đơn bán / phiếu trả dạng thẻ (kiểu app KiotViet): số + giờ + trạng thái, khách, từng dòng hàng
// (tên, ĐVT, mã · pallet, đơn giá × SL, thành tiền, ghi chú), tổng tiền; thông tin khác thu vào "Mở rộng".
const PHONE=window.matchMedia('(max-width: 760px)');
const SHOW_LINES=5;
function kvBody({r,no,kind,customer,lines,products,status,subtotal,discount,total,paid,sums,info}){
  const qty=lines.reduce((n,l)=>n+Number(l.qty||0),0);
  const st=isCancelled(r)?'Đã huỷ':status&&status!=='Đã ghi sổ'?status:'Hoàn thành';
  const line=(l,i)=>{const p=products.get(l.productId),price=Number(l.unitPrice??l.unitCost??0),q=Number(l.qty||0),pallet=l.noPallet?'':l.palletCode||'';
    return `<div class="kv-line"${i>=SHOW_LINES?' data-kv-more':''}><div class="kv-line-name"><b>${esc(l.label||p?.printName||p?.name||'')}</b>${p?.unit?`<span class="kv-unit">${esc(p.unit)}</span>`:''}</div>
      <small class="kv-code">${esc(p?.code||'')}${pallet?` · Pallet ${esc(pallet)}`:''}</small>
      <div class="kv-row"><span>${fmt(price)} × ${fmt(q)}</span><b>${fmt(price*q)}</b></div>${l.note?`<div class="kv-note">ⓘ ${esc(l.note)}</div>`:''}</div>`};
  const head=lines.slice(0,SHOW_LINES).map(line).join(''),rest=lines.slice(SHOW_LINES).map((l,i)=>line(l,i+SHOW_LINES)).join('');
  const totals=kind==='sale'?[['Tổng tiền hàng',subtotal,`<i class="kv-badge">${fmt(qty)}</i>`],['Giảm giá',discount],['Khách cần trả',total,'','kv-strong'],['Khách đã trả',paid,'','kv-blue'],['Còn nợ',total-paid,'','kv-strong']]:null;
  const others=info.filter(([k])=>!['Số chứng từ','Khách hàng / đối tác','Thời gian','Trạng thái'].includes(k));
  return `<div class="kv-doc">
    <section class="kv-card kv-head"><div><b>${esc(no)}</b><small>${esc(docTime(r))}</small></div><span class="kv-status ${isCancelled(r)?'off':''}">${esc(st)}</span></section>
    <section class="kv-card kv-cust"><span class="kv-avatar" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6z"/></svg></span><b>${esc(customer||r.supplier||r.party||'Khách lẻ')}</b></section>
    <section class="kv-card kv-lines">${head}${rest?`<div data-kv-box="lines" hidden>${rest}</div><button type="button" class="kv-expand" data-kv-toggle="lines" data-label="Xem thêm ${lines.length-SHOW_LINES} dòng"><span>Xem thêm ${lines.length-SHOW_LINES} dòng</span></button>`:''}</section>
    ${totals?`<section class="kv-card kv-totals">${totals.map(([k,v,extra='',cls=''])=>`<p class="${cls}"><span>${k} ${extra}</span><b>${fmt(v)}</b></p>`).join('')}</section>`:`<section class="kv-card">${sums}</section>`}
    ${r.note?`<section class="kv-card kv-notecard"><small>GHI CHÚ</small><p>${esc(r.note)}</p></section>`:''}
    <section class="kv-card kv-more"><div data-kv-box="info" hidden><dl class="kv-info">${others.filter(([k])=>k!=='Ghi chú').map(([k,v])=>`<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}${creatorTag(r)?`<div><dt>Người lập</dt><dd>${creatorTag(r)}</dd></div>`:''}</dl></div>
      <button type="button" class="kv-expand" data-kv-toggle="info" data-label="Mở rộng · thông tin khác"><span>Mở rộng · thông tin khác</span></button></section>
  </div>`;
}
export function recordPopup(s,id,actions={}){
  const found=documentKind(s,id);if(!found)return;
  const {kind,record:r}=found,no=r.orderNo||r.docNo||r.no||'';
  const customer=s.customers.find(c=>c.id===r.customerId)?.name||'';
  const isSupplierDoc=kind==='offset'||kind==='supplier_adjust';
  const products=new Map(s.products.map(p=>[p.id,p]));
  const lines=r.lines||[];
  const subtotal=lines.reduce((n,l)=>n+Number(l.qty||0)*Number(l.unitPrice??l.unitCost??0),0);
  const discount=Number(r.discount||0),total=r.total??(subtotal-discount),paid=Number(r.paid||0);
  const account=s.cashAccounts?.find(a=>a.id===(r.accountId||''))?.name||'';
  const status=r.status==='cancelled'?'Đã huỷ':r.status==='pending'?'Chờ admin duyệt':r.status==='approved'?'Đã duyệt':r.status||kind==='cash'?'Đã ghi sổ':'';
  const canEdit=!actions.readonly;
  const closedNote=s.periodClose?.through&&String(r.date)<=s.periodClose.through?'<p class="doc-closed">Đã nằm trong kỳ đã chốt: chỉ xem.</p>':'';

  const info=[
    ['Loại chứng từ',r.reason==='Cân đối tồn kho'?'Kiểm kê':r.kind==='transfer'?'Kết chuyển công nợ':isAnchor(r)?ANCHOR_LABEL:kind==='supplier_adjust'&&r.type==='discount'?TYPE.supplier_discount:TYPE[kind]||''],
    isAnchor(r)?['Thời gian áp dụng',anchorText(r)]:null,
    ['Số chứng từ',no],
    isSupplierDoc?['Nhà cung cấp',r.supplierName||'']:null,
    isSupplierDoc&&kind==='offset'?['Khách hàng',customer||'—']:null,
    isSupplierDoc?null:['Khách hàng / đối tác',customer||r.supplier||r.party||'—'],
    ['Thời gian',docTime(r)],
    ['Ngày ghi sổ',dmy(r.date)],
    status?['Trạng thái',status]:null,
    isCancelled(r)?['Lý do huỷ',`${r.cancelReason||''}${r.cancelledBy?' · '+r.cancelledBy:''}${r.cancelledAt?' · '+docTime({soldAt:r.cancelledAt}):''}`]:null,
    kind==='cash'&&r.saleOrderId?['Thuộc hoá đơn',`${r.saleOrderNo||''} (sửa / xoá qua hoá đơn)`]:null,
    account?['Quỹ / tài khoản',account]:null,
    r.refInvoice?['Hoá đơn gốc',r.refInvoice]:null,
    r.returnOrderNo?['Trả theo hoá đơn',r.returnOrderNo]:null,
    r.reason?['Lý do / ghi chú',kind==='cash'?r.category||CASH_REASON[r.reason]||r.reason:r.reason]:null,
    kind==='cash'&&r.party?['Đối tượng',r.party]:null,
    kind==='cash'&&r.handler?[r.kind==='receipt'?'Người thu':'Người chi',r.handler]:null,
    kind==='cash'&&r.method?['Phương thức thanh toán',r.method]:null,
    kind==='cash'&&(r.reason==='other_income'||r.reason==='other_expense')?['Hạch toán KQKD',r.inResult===true?'Có (tính vào '+(r.kind==='receipt'?'doanh thu':'chi phí')+')':'Không']:null,
    r.kho||r.saleSpace?['Ghi cho kho',khoName(r.saleSpace||r.kho)]:null,
    r.returnReason?['Lý do trả',r.returnReason]:null,
    r.note?['Ghi chú',r.note]:null,
  ].filter(Boolean);

  const lineRows=lines.map(l=>{
    const p=products.get(l.productId),price=Number(l.unitPrice??l.unitCost??0),qty=Number(l.qty||0);
    const pallet=l.noPallet?'Không gán pallet':l.palletCode||'—';
    const cnt=r.reason==='Cân đối tồn kho'&&l.countedQty!==undefined&&p&&l.palletCode?(()=>{const b=countedBalance(s,p,r,l.palletCode),df=Math.round((Number(l.countedQty)-b)*1000)/1000;return `<small class="muted">Kiểm kê: tồn sổ ${fmt(b)} → thực tế ${fmt(l.countedQty)} (${df>0?'+':''}${fmt(df)})</small>`})():'';
    return `<tr><td><b>${esc(p?.code||'')}</b></td><td>${esc(l.label||p?.printName||p?.name||'')}${l.note?`<small class="muted">${esc(l.note)}</small>`:''}${cnt}</td><td>${esc(pallet)}</td><td class="money">${fmt(qty)} ${esc(p?.unit||'')}</td><td class="money">${fmt(price)}</td><td class="money">${fmt(qty*price)}</td></tr>`;
  }).join('');

  const sums=kind==='sale'?`<div class="document-totals">${[['Tiền hàng',subtotal],['Giảm giá',discount],['Khách cần trả',total],['Đã thanh toán',paid],['Còn nợ',total-paid]].map(([k,v])=>`<div>${k}<strong>${fmt(v)} ₫</strong></div>`).join('')}</div>`:
    (kind==='return'?`<div class="document-totals"><div>Giảm công nợ<strong>${fmt(r.creditAmount)} ₫</strong></div>${r.refunded?`<div>Đã trả lại khách<strong>${fmt(r.refunded)} ₫</strong></div>`:''}</div>`:
    (kind==='debt'&&isAnchor(r)?`<div class="document-totals"><div>Nợ chốt tại ${esc(anchorText(r))} (mọi kho)<strong>${fmt(r.targetTotal)} ₫</strong></div></div><p class="muted">Tại thời điểm áp dụng, nợ của khách (cộng mọi kho) được chốt đúng số trên; số tiền điều chỉnh ở dòng công nợ tự tính lại khi chứng từ trước thời điểm đó thay đổi. Chứng từ sau thời điểm áp dụng cộng tiếp như bình thường.</p>`:
    kind==='debt'||kind==='cash'?`<div class="document-totals"><div>Số tiền${isCancelled(r)?' (đã huỷ, không tính)':''}<strong>${fmt(r.amount)} ₫</strong></div></div>`:
    kind==='offset'?`<div class="document-totals"><div>Số tiền bù trừ<strong>${fmt(-r.amount)} ₫</strong></div><div>Giảm nợ phải trả NCC<strong>${fmt(-r.amount)} ₫</strong></div><div>Giảm nợ phải thu khách<strong>${fmt(-r.amount)} ₫</strong></div></div><p class="muted">Một phiếu bù trừ ghi hai bút toán: giảm nợ NCC (sổ NCC) và giảm nợ khách (sổ công nợ khách, loại "Bù trừ"). Không phát sinh tiền mặt.</p>`:
    kind==='supplier_adjust'?`<div class="document-totals"><div>${r.amount>0?'Tăng':'Giảm'} nợ phải trả NCC<strong>${fmt(Math.abs(r.amount))} ₫</strong></div></div>`:''));

  // Actions by kind (only what the app allows; the edit screens check the rules again).
  // Sửa (khi chưa huỷ), Huỷ (giữ phiếu và số, trạng thái "Đã huỷ") và Xoá hẳn (chỉ admin) cho mọi loại phiếu.
  const buttons=[],off=isCancelled(r);
  const closed=!!(s.periodClose?.through&&String(r.date)<=s.periodClose.through);
  const returned=kind==='sale'&&(s.inventoryDocs||[]).some(d=>d.returnOrderId===r.id&&!isCancelled(d));
  const locked=r.periodCarry||(r.reason==='Cân đối tồn kho'&&r.status==='approved');
  if(canEdit&&!off&&!closed&&kind==='sale'&&actions.editSale&&!returned)buttons.push(['Sửa đơn bán','edit-sale']);
  if(canEdit&&!off&&!closed&&kind==='return'&&actions.editReturn)buttons.push(['Sửa phiếu trả','edit-return']);
  if(canEdit&&!off&&!closed&&(kind==='receipt'||kind==='issue')&&actions.editWarehouse&&!locked)buttons.push(['Sửa chứng từ','edit-doc']);
  if(canEdit&&!off&&!closed&&isSupplierDoc&&actions.editSupplier)buttons.push(['Sửa phiếu','edit-supplier']);
  if(canEdit&&!closed&&['sale','return','receipt','issue','offset','supplier_adjust'].includes(kind)&&!returned&&!locked){if(actions.cancelDoc&&!off)buttons.push(['Huỷ phiếu','cancel-doc']);if(actions.deleteDoc)buttons.push(['Xoá phiếu','delete-doc'])}
  if(canEdit&&kind==='debt'&&actions.editDebt&&!closed){if(!off)buttons.push(...(r.kind==='transfer'?[]:[['Sửa phiếu','edit-debt']]),['Huỷ phiếu','delete-debt']);if(actions.deleteDebt)buttons.push(['Xoá phiếu','remove-debt'])}
  // Phiếu thu / chi: Huỷ (kế toán, admin; giữ số phiếu) và Xoá (chỉ admin; mất số phiếu). cash-cancel.js
  if(canEdit&&kind==='cash'&&!closed&&!r.saleOrderId){if(actions.editCash&&!isCancelled(r))buttons.push(['Sửa phiếu','edit-cash']);if(actions.cancelCash&&!isCancelled(r))buttons.push(['Huỷ phiếu','cancel-cash']);if(actions.deleteCash)buttons.push(['Xoá phiếu','delete-cash'])}

  // Phiếu nhập mua: đủ cột như mẫu phiếu nhập cũ.
  if(isPurchase(r)){
    const t=purchaseTotals(r);
    info.splice(0,info.length,...[['Mã nhập hàng',no],['Thời gian',docTime(r)],['Mã nhà cung cấp',r.supplierCode||'—'],['Tên nhà cung cấp',r.supplier||'—'],['Trạng thái',statusText(r)],isCancelled(r)?['Lý do huỷ',`${r.cancelReason||''}${r.cancelledBy?' · '+r.cancelledBy:''}${r.cancelledAt?' · '+docTime({soldAt:r.cancelledAt}):''}`]:null,r.note?['Ghi chú',r.note]:null,r.legacySource?['Nguồn',`Nhập từ ${r.legacySource}${r.importSource?' · '+r.importSource:''}`]:null].filter(Boolean));
    var purchaseTable=`<div class="commerce-table"><table class="data-table doc-lines"><thead><tr><th>STT</th><th>Mã hàng</th><th>Tên hàng</th><th>ĐVT</th><th>Ghi chú hàng hoá</th><th>Pallet</th><th class="money">Số lượng</th><th class="money">Giá nhập</th><th class="money">Giảm giá</th><th class="money">Thành tiền</th></tr></thead><tbody>${lines.map((l,i)=>{const p=products.get(l.productId);return `<tr><td>${i+1}</td><td><b>${esc(p?.code||'')}</b></td><td>${esc(l.label||p?.printName||p?.name||'')}</td><td>${esc(p?.unit||'')}</td><td>${esc(l.note||'')}</td><td>${esc(l.noPallet?'Không gán pallet':l.palletCode||'—')}</td><td class="money">${fmt(l.qty)}</td><td class="money">${fmt(l.unitCost)}</td><td class="money">${fmt(l.discount)}</td><td class="money">${fmt(lineAmount(l))}</td></tr>`}).join('')}</tbody></table></div>`;
    var purchaseSums=`<div class="document-totals">${[['Tổng số mặt hàng',t.items,''],['Tổng số lượng',t.qty,''],['Tổng tiền hàng',t.goods,' ₫'],['Giảm giá',t.discount,' ₫'],['Cần trả NCC',t.total,' ₫']].map(([k,v,u])=>`<div>${k}<strong>${fmt(v)}${u}</strong></div>`).join('')}</div>`;
  }
  const m=modal(`${r.kind==='transfer'?'Kết chuyển công nợ':isAnchor(r)?ANCHOR_LABEL:kind==='supplier_adjust'&&r.type==='discount'?TYPE.supplier_discount:TYPE[kind]||'Chứng từ'} · ${no}`);
  m.root.querySelector('.commerce-dialog').classList.add('document-view');
  const kv=PHONE.matches&&(kind==='sale'||kind==='return')&&lines.length?kvBody({r,no,kind,customer,lines,products,status,subtotal,discount,total,paid,sums,info}):'';
  m.body.innerHTML=kv?`${closedNote}${kv}<div class="modal-actions">${buttons.map(([label,act])=>`<button type="button" class="btn ${/^(delete|cancel|remove)/.test(act)?'outline danger-btn':'outline'}" data-doc-act="${act}">${esc(label)}</button>`).join('')}<button type="button" class="btn primary" data-doc-close>Đóng</button></div>`:`${closedNote}
  <dl class="doc-info">${info.map(([k,v])=>`<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}${creatorTag(r)?`<div><dt>Người lập</dt><dd>${creatorTag(r)}</dd></div>`:''}</dl>
  ${purchaseTable??''}${!purchaseTable&&lines.length?`<div class="commerce-table"><table class="data-table doc-lines"><thead><tr><th>Mã hàng</th><th>Diễn giải</th><th>Pallet</th><th class="money">Số lượng</th><th class="money">Đơn giá</th><th class="money">Thành tiền</th></tr></thead><tbody>${lineRows}</tbody></table></div>`:''}
  ${purchaseSums??sums}
  <div class="modal-actions">${buttons.map(([label,act])=>`<button type="button" class="btn ${/^(delete|cancel|remove)/.test(act)?'outline danger-btn':'outline'}" data-doc-act="${act}">${esc(label)}</button>`).join('')}<button type="button" class="btn primary" data-doc-close>Đóng</button></div>`;

  m.body.querySelector('[data-doc-close]').onclick=m.close;
  if(kv){m.root.querySelector('.commerce-dialog').classList.add('kv-dialog');m.body.querySelectorAll('[data-kv-toggle]').forEach(b=>b.onclick=()=>{const box=m.body.querySelector(`[data-kv-box="${b.dataset.kvToggle}"]`);const open=box.hidden;box.hidden=!open;b.classList.toggle('on',open);b.querySelector('span').textContent=open?'Thu gọn':b.dataset.label})}
  // The edit screens open above the popups: close every popup first.
  const leave=fn=>()=>{document.querySelectorAll('.commerce-overlay:not(.sd-host)').forEach(x=>x.remove());fn()}; // cửa sổ Chi tiết bán hàng giữ lại
  const on=(act,fn)=>{const b=m.body.querySelector(`[data-doc-act="${act}"]`);if(b)b.onclick=leave(fn)};
  on('edit-sale',()=>actions.editSale?.(r.id));
  on('edit-return',()=>actions.editReturn?.(r.id));
  on('edit-doc',()=>actions.editWarehouse?.(r.id));
  // Phiếu công nợ: form sửa / huỷ mở chồng lên, popup này đóng lại.
  const own=(act,fn)=>{const b=m.body.querySelector(`[data-doc-act="${act}"]`);if(b)b.onclick=()=>{m.close();fn()}};
  own('edit-debt',()=>actions.editDebt(r));own('delete-debt',()=>actions.cancelDebt(r));
  own('edit-cash',()=>actions.editCash(r));own('edit-supplier',()=>actions.editSupplier(r));own('cancel-doc',()=>actions.cancelDoc(r));own('delete-doc',()=>actions.deleteDoc(r));own('remove-debt',()=>actions.deleteDebt(r));own('cancel-cash',()=>actions.cancelCash(r));own('delete-cash',()=>actions.deleteCash(r));
}
