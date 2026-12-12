import {confirmPurchase,lastPurchaseCost} from './purchase-doc.js';
import {parseMoney,moneyValue} from './money-field.js';
import {prepareWarehouse,receiptReasons,ADJUSTMENT} from './approval.js';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const NF_VN=new Intl.NumberFormat('vi-VN'),money=n=>NF_VN.format(Number(n||0));
export const purchasePallet=(code,date)=>`${String(code).replace(/\s+/g,'').toUpperCase()}-${date.slice(8,10)}${date.slice(5,7)}${date.slice(2,4)}`;
export function nextPurchasePallet(state,productId,date){
 const product=state.products.find(p=>p.id===productId);if(!product)return '';
 const base=purchasePallet(product.code,date),used=new Set([...(state.inventoryDocs||[]),...(state.purchaseDrafts||[])].flatMap(d=>(d.lines||[]).map(l=>l.palletCode)));
 let n=1;while(used.has(`${base}-${String(n).padStart(2,'0')}`))n++;
 return `${base}-${String(n).padStart(2,'0')}`;
}
export function newPurchaseDraft(state,id,date){
  state.purchaseDrafts??=[];
  const draft={id:id('pn-draft'),date,supplier:'',reason:'Nhập mua hàng',note:'',lines:[]};
  state.purchaseDrafts.push(draft);state.activePurchaseId=draft.id;return draft;
}
export {confirmPurchase} from './purchase-doc.js';
const amount=l=>Number(l.qty||0)*Number(l.unitCost||0)-Number(l.discount||0);
// Suppliers known in this warehouse: stored records and names on earlier purchases.
function supplierList(state){
  const map=new Map();
  for(const r of state.suppliers||[])if(r.name)map.set(r.name.trim().toLowerCase(),{name:r.name.trim(),code:r.code||''});
  for(const d of state.inventoryDocs||[])if(d.reason==='Nhập mua hàng'&&d.supplier){const k=d.supplier.trim().toLowerCase();if(!map.has(k)||!map.get(k).code&&d.supplierCode)map.set(k,{name:d.supplier.trim(),code:d.supplierCode||map.get(k)?.code||''})}
  return [...map.values()];
}
// Màn hình Nhập hàng: bảng đủ cột như phiếu nhập cũ (Mã hàng, Tên hàng, ĐVT, Ghi chú hàng hoá,
// Số lượng, Giá nhập, Giảm giá, Thành tiền); bên phải: mã phiếu, thời gian, NCC, tổng.
export function purchasePage(state){
  const drafts=state.purchaseDrafts||[],draft=drafts.find(d=>d.id===state.activePurchaseId)||drafts[0];
  if(!draft)return '<section class="page"><h1>Nhập hàng</h1><button class="btn primary" id="purchase-new">＋ Phiếu nhập mới</button><button type="button" class="btn outline" data-purchase-history>Lịch sử chứng từ</button></section>';
  const products=new Map(state.products.map(p=>[p.id,p])),lines=draft.lines;
  const goods=lines.reduce((n,l)=>n+Number(l.qty||0)*Number(l.unitCost||0),0),discount=lines.reduce((n,l)=>n+Number(l.discount||0),0);
  const qty=lines.reduce((n,l)=>n+Number(l.qty||0),0),items=new Set(lines.map(l=>l.productId).filter(Boolean)).size;
  const options=line=>state.products.filter(p=>!p.discontinued||p.id===line.productId).map(p=>`<option value="${esc(p.id)}" ${p.id===line.productId?'selected':''}>${esc(p.code)} (${esc(p.name)})</option>`).join('');
  const tab=(d,i)=>`<button class="invoice-tab ${d.id===draft.id?'active':''}" data-purchase-tab="${esc(d.id)}">${d.editOf?'Sửa '+esc(d.editNo||''):'Phiếu nhập '+(i+1)}</button>`;
  return `<div class="sales-screen purchase-screen"><section class="workspace"><div class="invoice-tabs">${drafts.map(tab).join('')}<button class="new-tab" id="purchase-new" aria-label="Thêm phiếu nhập">＋</button></div>
  <div class="draft-area"><div class="toolbar"><button class="btn primary" id="purchase-add">＋ Thêm dòng hàng</button><button class="btn outline" id="purchase-product-new">＋ Tạo mã hàng</button><button type="button" class="btn outline" data-purchase-history>Lịch sử chứng từ</button></div>
  ${lines.length?`<div class="purchase-table-wrap"><table class="data-table purchase-table"><thead><tr><th>STT</th><th>Mã hàng</th><th>Tên hàng</th><th>ĐVT</th><th>Ghi chú hàng hoá</th><th class="money">Số lượng</th><th class="money">Giá nhập</th><th class="money">Giảm giá</th><th class="money">Thành tiền</th><th></th></tr></thead><tbody>
  ${lines.map((line,i)=>{const p=products.get(line.productId);return `<tr data-purchase-line="${esc(line.id)}"><td data-label="STT">${i+1}</td>
   <td class="pt-code" data-label="Mã hàng"><select data-purchase-product><option value="">Chọn mã hàng</option>${options(line)}</select></td>
   <td class="pt-name" data-label="Tên hàng">${esc(line.label||p?.printName||p?.name||'')}<small>${p?(p.trackStock===false?'Không theo dõi tồn':'Tự tạo mã lô khi xác nhận'):''}</small></td><td data-label="ĐVT">${esc(p?.unit||'')}</td>
   <td data-label="Ghi chú hàng hoá"><input data-purchase-field="note" value="${esc(line.note||'')}" placeholder="Ghi chú"></td>
   <td data-label="Số lượng"><input class="money" data-purchase-field="qty" type="number" min=".001" step=".001" value="${esc(line.qty)}"></td>
   <td data-label="Giá nhập"><input class="money" data-purchase-field="unitCost" type="text" inputmode="numeric" data-money value="${esc(moneyValue(line.unitCost))}" placeholder="Nhập sau"></td>
   <td data-label="Giảm giá"><input class="money" data-purchase-field="discount" type="text" inputmode="numeric" data-money value="${esc(moneyValue(line.discount||''))}" placeholder="0"></td>
   <td class="money" data-label="Thành tiền"><strong data-purchase-total>${money(amount(line))}</strong></td><td><button class="delete-line" data-purchase-remove title="Bỏ dòng">×</button></td></tr>`}).join('')}
  </tbody></table></div>`:'<div class="empty-state"><h3>Chưa có hàng nhập</h3><p>Bấm Thêm dòng hàng để chọn mã và nhập số lượng.</p></div>'}
  </div><label class="draft-note">Ghi chú<textarea data-purchase-meta="note">${esc(draft.note)}</textarea></label></section>
  <aside class="checkout"><div class="checkout-head"><h2>${draft.editOf?'Sửa phiếu nhập':'Thông tin phiếu nhập'}</h2><span class="draft-badge">${draft.editOf?'ĐANG SỬA':'NHÁP'}</span></div>
  ${draft.editOf?`<div class="purchase-meta"><span>Mã nhập hàng</span><strong>${esc(draft.editNo||'')}</strong></div>`:`<label class="purchase-meta">Mã nhập hàng<input data-purchase-meta="docNo" value="${esc(draft.docNo||'')}" placeholder="Bỏ trống = tự động (PN…)" autocomplete="off"></label>`}
  <label class="purchase-meta">Thời gian (ngày nhập)<input type="date" data-purchase-meta="date" value="${esc(draft.date)}"></label>
  <label class="purchase-meta">Mã nhà cung cấp<input data-purchase-meta="supplierCode" value="${esc(draft.supplierCode||'')}" placeholder="VD NCC000022" list="purchase-supplier-codes"></label>
  <label class="purchase-meta">Tên nhà cung cấp<input data-purchase-meta="supplier" value="${esc(draft.supplier)}" placeholder="Bỏ trống = Nhà cung cấp lẻ" list="purchase-suppliers"></label>
  <datalist id="purchase-suppliers">${supplierList(state).map(x=>`<option value="${esc(x.name)}">${esc(x.code)}</option>`).join('')}</datalist><datalist id="purchase-supplier-codes">${supplierList(state).filter(x=>x.code).map(x=>`<option value="${esc(x.code)}">${esc(x.name)}</option>`).join('')}</datalist>
  <label class="purchase-meta">Lý do nhập<select data-purchase-meta="reason">${receiptReasons.map(r=>`<option ${r===draft.reason?'selected':''}>${esc(r)}</option>`).join('')}</select></label>${draft.reason===ADJUSTMENT?'<p class="pending-badge">Chờ admin duyệt mới cập nhật tồn kho.</p>':''}
  <div class="summary-row"><span>Tổng số mặt hàng</span><strong id="purchase-items">${money(items)}</strong></div>
  <div class="summary-row"><span>Tổng số lượng</span><strong id="purchase-qty">${money(qty)}</strong></div>
  <div class="summary-row"><span>Tổng tiền hàng</span><strong id="purchase-goods">${money(goods)} ₫</strong></div>
  <div class="summary-row"><span>Giảm giá</span><strong id="purchase-discount">${money(discount)} ₫</strong></div>
  <div class="summary-row total"><span>Cần trả nhà cung cấp</span><strong id="purchase-subtotal">${money(goods-discount)} ₫</strong></div>
  <small>Giá nhập có thể bổ sung sau. Nháp tự lưu; xác nhận mới ghi tăng tồn kho và công nợ nhà cung cấp.</small><p id="purchase-error" role="alert"></p>
  <div class="confirm-area">${draft.editOf?'<button class="btn outline" id="purchase-cancel-edit">Huỷ sửa</button>':''}<button class="btn primary" id="purchase-confirm">${draft.editOf?'LƯU THAY ĐỔI PHIẾU':'XÁC NHẬN NHẬP HÀNG'}</button></div></aside></div>`;
}
export function bindPurchase(state,ctx){
  const active=()=>ctx.getState().purchaseDrafts.find(d=>d.id===ctx.getState().activePurchaseId)||ctx.getState().purchaseDrafts[0];
  const save=()=>ctx.save();
  document.querySelector('#purchase-new').onclick=()=>{newPurchaseDraft(ctx.getState(),ctx.id,ctx.now());save();ctx.render()};
  if(!state.purchaseDrafts?.length)return;
  document.querySelectorAll('[data-purchase-tab]').forEach(b=>b.onclick=()=>{ctx.getState().activePurchaseId=b.dataset.purchaseTab;save();ctx.render()});
  document.querySelector('#purchase-add').onclick=()=>{active().lines.push({id:ctx.id('pn-line'),productId:'',qty:1,unitCost:'',discount:'',note:''});save();ctx.render()};
  document.querySelector('#purchase-product-new').onclick=ctx.addProduct;
  const totals=()=>{const ls=active().lines,goods=ls.reduce((n,l)=>n+Number(l.qty||0)*Number(l.unitCost||0),0),disc=ls.reduce((n,l)=>n+Number(l.discount||0),0),set=(id,v)=>{const e=document.querySelector(id);if(e)e.textContent=v};
    set('#purchase-qty',money(ls.reduce((n,l)=>n+Number(l.qty||0),0)));set('#purchase-goods',money(goods)+' ₫');set('#purchase-discount',money(disc)+' ₫');set('#purchase-subtotal',money(goods-disc)+' ₫')};
  document.querySelectorAll('[data-purchase-meta]').forEach(input=>input.oninput=()=>{const d=active();d[input.dataset.purchaseMeta]=input.value;
    // Tên ↔ mã NCC: chọn một thì điền nốt cái kia khi đã biết.
    const known=supplierList(ctx.getState());
    if(input.dataset.purchaseMeta==='supplier'){const m=known.find(x=>x.name.toLowerCase()===input.value.trim().toLowerCase());if(m?.code){d.supplierCode=m.code;const c=document.querySelector('[data-purchase-meta="supplierCode"]');if(c)c.value=m.code}}
    if(input.dataset.purchaseMeta==='supplierCode'){const m=known.find(x=>x.code&&x.code.toLowerCase()===input.value.trim().toLowerCase());if(m){d.supplier=m.name;const c=document.querySelector('[data-purchase-meta="supplier"]');if(c)c.value=m.name}}
    if(input.type==='date'&&!d.editOf){for(const line of d.lines)line.palletCode=''}save();if(input.type==='date'||input.tagName==='SELECT')ctx.render()});
  document.querySelectorAll('[data-purchase-line]').forEach(row=>{
    const getLine=()=>active().lines.find(l=>l.id===row.dataset.purchaseLine),select=row.querySelector('select');
    select.onchange=()=>{const l=getLine(),prevAuto=lastPurchaseCost(state,l.productId);l.productId=select.value;l.palletCode='';delete l.label;if(l.unitCost===''||l.unitCost===undefined||l.unitCost===null||(prevAuto!==''&&Number(l.unitCost)===prevAuto))l.unitCost=lastPurchaseCost(state,l.productId);save();ctx.render()};ctx.enhanceSelect(select,'product');
    row.querySelectorAll('[data-purchase-field]').forEach(input=>input.oninput=()=>{const line=getLine(),f=input.dataset.purchaseField,v=f==='unitCost'||f==='discount'?parseMoney(input.value,{empty:''}):input.value;line[f]=Number.isNaN(v)?input.value:v;save();row.querySelector('[data-purchase-total]').textContent=money(amount(line));totals()});
    row.querySelector('[data-purchase-remove]').onclick=()=>{active().lines=active().lines.filter(l=>l.id!==row.dataset.purchaseLine);save();ctx.render()};
  });
  const cancel=document.querySelector('#purchase-cancel-edit');
  if(cancel)cancel.onclick=()=>{if(!confirm('Bỏ các thay đổi đang sửa của phiếu này?'))return;const s=ctx.getState(),d=active();s.purchaseDrafts=s.purchaseDrafts.filter(x=>x.id!==d.id);s.activePurchaseId=s.purchaseDrafts[0]?.id||'';save();ctx.render()};
  document.querySelector('#purchase-confirm').onclick=async event=>{
    const button=event.currentTarget;button.disabled=true;
    try{const next=structuredClone(ctx.getState()),doc=confirmPurchase(next,active().id,ctx.id);await ctx.commit(next);ctx.render();ctx.toast(doc.status==='pending'?'Đã gửi phiếu chờ admin duyệt':doc.editedAt?'Đã lưu thay đổi '+doc.docNo:'Đã lưu '+doc.docNo+' và cập nhật tồn kho')}
    catch(error){document.querySelector('#purchase-error').textContent=error.message;button.disabled=false}
  };
}
