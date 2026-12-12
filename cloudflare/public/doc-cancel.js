// Huỷ / Xoá chứng từ, thống nhất cho mọi loại phiếu:
//  - Huỷ (kế toán, admin): huỷ ghi sổ. Phiếu còn nguyên, giữ số phiếu, trạng thái "Đã huỷ" kèm lý do,
//    người huỷ, giờ huỷ. Tồn kho, công nợ khách / NCC, tiền quỹ tính lại như chưa có phiếu.
//  - Xoá (chỉ admin): gỡ ghi sổ và xoá hẳn phiếu khỏi sổ, số phiếu không còn; bản sao + lý do ở
//    deletedDocs (nhật ký thao tác đọc lý do ở đó).
// Loại phiếu: hoá đơn bán (orders), phiếu kho (inventoryDocs: nhập mua, nhập / xuất khác, xuất huỷ,
// cân đối chờ duyệt, trả hàng), phiếu công nợ khách (debtAdjustments), phiếu NCC (supplierEntries).
// Phiếu thu / chi: cash-cancel.js (cùng quy tắc). Ghi thẳng vào kho chứa phiếu qua updateSpace.
import {modal} from './compact-ui.js';
import {esc} from './workspace-redesign.js';
import {debtChanged} from './all-spaces.js';
import {deleteSale} from './sales-edit.js';
import {negativePallets,RETURN_FREE} from './return-edit.js';
import {ADJUSTMENT} from './approval.js';
import {isAdminUser} from './cash-cancel.js';
import {syncSaleReceipts} from './common-cash.js';
import {markDataChanged} from './warehouse.js';

export const isCancelled=d=>d?.status==='cancelled';
export const isReturn=d=>!!(d&&(d.returnOrderId||d.returnSource));
// Phiếu trả còn hiệu lực của một hoá đơn (phiếu trả đã huỷ không tính).
export const activeReturns=(s,orderId)=>(s.inventoryDocs||[]).filter(d=>d.returnOrderId===orderId&&!isCancelled(d));
const fmt=n=>new Intl.NumberFormat('vi-VN').format(Math.round(Number(n||0)));
const dmy=d=>String(d).slice(8,10)+'/'+String(d).slice(5,7)+'/'+String(d).slice(0,4);
const stamp=({reason,by,at})=>({status:'cancelled',cancelReason:String(reason).trim(),cancelledAt:at,...(by?{cancelledBy:by}:{})});
function assertOpen(s,date){const t=s.periodClose?.through;if(t&&date<=t)throw Error(`Sổ đã chốt đến ${dmy(t)}: không huỷ / xoá chứng từ trong kỳ đó.`)}
const needReason=r=>{if(!String(r||'').trim())throw Error('Cần ghi lý do.')};
const keep=(s,kind,d,no,extra,{reason,by,at})=>{s.deletedDocs=[...(s.deletedDocs||[]),{id:'deleted-'+d.id,kind,docNo:no,date:d.date,customerId:d.customerId||'',total:extra,reason:String(reason).trim(),by,at,data:structuredClone(d)}]};

// Loại chứng từ theo nội dung phiếu.
export const kindOf=d=>d?.orderNo!==undefined&&d?.lines?'sale':isReturn(d)?'return':d?.supplierKey!==undefined?'supplier':(d?.type==='receipt'||d?.type==='issue')?'stock':'debt';
// Tìm chứng từ và loại của nó.
export function findDoc(s,id){
  let d=(s.orders||[]).find(x=>x.id===id);if(d)return {kind:'sale',doc:d,no:d.orderNo};
  d=(s.inventoryDocs||[]).find(x=>x.id===id);if(d)return {kind:isReturn(d)?'return':'stock',doc:d,no:d.docNo};
  d=(s.debtAdjustments||[]).find(x=>x.id===id);if(d)return {kind:'debt',doc:d,no:d.docNo};
  d=(s.supplierEntries||[]).find(x=>x.id===id);if(d)return {kind:'supplier',doc:d,no:d.docNo};
  return null;
}
// Lý do không huỷ / xoá được (chuỗi rỗng = được). Dùng cả để ẩn nút.
export function blockReason(s,id,mode){
  const f=findDoc(s,id);if(!f)return 'Không tìm thấy chứng từ (có thể đã bị xoá ở nơi khác).';
  const {kind,doc}=f,t=s.periodClose?.through;
  if(t&&doc.date<=t)return `Sổ đã chốt đến ${dmy(t)}: chứng từ trong kỳ đó chỉ xem.`;
  if(mode==='cancel'&&isCancelled(doc))return 'Chứng từ đã huỷ rồi.';
  if(kind==='sale'&&activeReturns(s,doc.id).length)return 'Hoá đơn đã có phiếu trả hàng: huỷ / xoá phiếu trả trước.';
  if(kind==='stock'&&doc.periodCarry)return 'Phiếu số dư chuyển kỳ được tạo khi chốt sổ, không huỷ / xoá được.';
  if(kind==='stock'&&doc.reason===ADJUSTMENT&&doc.status==='approved')return 'Phiếu cân đối đã duyệt được khoá. Lập phiếu cân đối mới để điều chỉnh lại.';
  if(kind==='debt'&&doc.kind==='anchor')return 'Phiếu chốt nợ huỷ ở nút Huỷ phiếu của phiếu chốt.';
  return '';
}

// Tồn kho: gỡ phiếu (đã đánh dấu huỷ / xoá ở next) không được làm pallet nào âm thêm.
function checkStock(before,next,doc){
  if(isCancelled(before.inventoryDocs.find(d=>d.id===doc.id)))return;
  if(RETURN_FREE&&isReturn(doc))return; // TẠM THỜI: phiếu trả huỷ / xoá được cả khi tồn âm (return-edit.js)
  const bad=negativePallets(before,next,new Set((doc.lines||[]).map(l=>l.productId)));
  if(bad.length)throw Error('Hàng của phiếu đã được bán / xuất tiếp, huỷ sẽ làm tồn kho âm: '+bad.slice(0,3).join('; ')+'.');
}

// Huỷ: s được sửa tại chỗ. who = {reason, by, at}.
export function cancelDoc(s,id,who){
  needReason(who.reason);const msg=blockReason(s,id,'cancel');if(msg)throw Error(msg);
  const {kind,doc}=findDoc(s,id),before={products:s.products,orders:s.orders,inventoryDocs:s.inventoryDocs.map(d=>d.id===id?structuredClone(d):d)};
  if(kind==='sale'){
    s.ledger=(s.ledger||[]).filter(l=>l.orderId!==id);
    const r=(s.cashVouchers||[]).find(v=>v.id===doc.receiptId||v.saleOrderId===id);
    if(r&&!isCancelled(r)){s.cashEntries=(s.cashEntries||[]).filter(e=>e.voucherId!==r.id);s.ledger=s.ledger.filter(l=>l.orderId!==r.id);Object.assign(r,stamp({...who,reason:'Huỷ hoá đơn '+doc.orderNo+': '+who.reason}))}
    s.printJobs=(s.printJobs||[]).filter(j=>j.orderId!==id);
    Object.assign(doc,stamp(who));
  }else if(kind==='stock'||kind==='return'){
    Object.assign(doc,stamp(who),{editedAt:who.at});
    s.ledger=(s.ledger||[]).filter(l=>l.orderId!==id);
    checkStock(before,s,doc);
  }else if(kind==='debt'){
    // Phiếu kết chuyển (KC): huỷ cả cặp.
    const pair=doc.pairId?(s.debtAdjustments||[]).find(d=>d.id===doc.pairId):null;
    s.ledger=(s.ledger||[]).filter(l=>l.orderId!==id&&l.orderId!==pair?.id);Object.assign(doc,stamp(who));if(pair)Object.assign(pair,stamp(who));
  }else if(kind==='supplier'){
    s.ledger=(s.ledger||[]).filter(l=>l.orderId!==id);Object.assign(doc,stamp(who));
  }
  markDataChanged(); // phiếu đổi tại chỗ: tồn kho tính lại
  return doc;
}

// Xoá hẳn (admin). s được sửa tại chỗ.
export function deleteDoc(s,id,who){
  needReason(who.reason);const msg=blockReason(s,id,'delete');if(msg)throw Error(msg);
  const {kind,doc,no}=findDoc(s,id),before={products:s.products,orders:s.orders,inventoryDocs:s.inventoryDocs};
  if(kind==='sale'){Object.assign(s,deleteSale(s,id,who));return doc}
  if(kind==='stock'||kind==='return'){
    s.inventoryDocs=s.inventoryDocs.filter(d=>d.id!==id);s.ledger=(s.ledger||[]).filter(l=>l.orderId!==id);
    checkStock(before,s,doc);keep(s,kind==='return'?'return':'inventory',doc,no,Number(doc.creditAmount||0),who);return doc;
  }
  if(kind==='debt'){const gone=new Set([id,doc.pairId].filter(Boolean));s.debtAdjustments=s.debtAdjustments.filter(d=>!gone.has(d.id));s.ledger=(s.ledger||[]).filter(l=>!gone.has(l.orderId));keep(s,'debt_adjustment',doc,no,Math.abs(Number(doc.amount||0)),who);return doc}
  if(kind==='supplier'){s.supplierEntries=s.supplierEntries.filter(d=>d.id!==id);s.ledger=(s.ledger||[]).filter(l=>l.orderId!==id);keep(s,'supplier_entry',doc,no,Math.abs(Number(doc.amount||0)),who);return doc}
}

const LABEL={sale:'hoá đơn',return:'phiếu trả hàng',stock:'phiếu kho',debt:'phiếu công nợ',supplier:'phiếu công nợ NCC'};
const EFFECT={sale:'tồn kho, công nợ khách và tiền thu trên hoá đơn',return:'tồn kho và công nợ khách',stock:'tồn kho (và nợ nhà cung cấp nếu là phiếu nhập mua)',debt:'công nợ khách',supplier:'nợ nhà cung cấp (và nợ khách nếu là bù trừ)'};

// Hộp thoại hỏi lý do rồi ghi vào kho spaceId. mode: 'cancel' | 'delete'.
export function openDocAction(c,spaceId,doc,mode,done){
  const s0=c.scope===spaceId?c.getState():null,kind=kindOf(doc),no=doc.orderNo||doc.docNo||'',del=mode==='delete',m=modal(`${del?'Xoá':'Huỷ'} ${LABEL[kind]} · ${no}`);
  const pre=s0?blockReason(s0,doc.id,mode):'';
  m.body.innerHTML=pre?`<p class="cloud-error">${esc(pre)}</p><div class="modal-actions"><button type="button" class="btn primary" data-close>Đóng</button></div>`:`<form><p>${del
    ?`Xoá hẳn ${LABEL[kind]} <b>${esc(no)}</b> ngày ${dmy(doc.date)}${isCancelled(doc)?' (đã huỷ)':''}. Phiếu và số phiếu không còn trong sổ; ${EFFECT[kind]} tính lại như chưa có phiếu. Bản sao phiếu và lý do được lưu trong nhật ký. Không hoàn tác được.`
    :`Huỷ ghi sổ ${LABEL[kind]} <b>${esc(no)}</b> ngày ${dmy(doc.date)}. Phiếu vẫn còn với trạng thái <b>Đã huỷ</b> và giữ số phiếu; ${EFFECT[kind]} tính lại như chưa có phiếu.`}</p>
    <label>Lý do ${del?'xoá':'huỷ'}<input name="reason" required placeholder="VD: lập nhầm, trùng phiếu…"></label>
    <p class="cloud-error" data-error role="alert"></p><div class="modal-actions"><button type="button" class="btn outline" data-close>Không ${del?'xoá':'huỷ'}</button><button class="btn primary danger-btn" type="submit">${del?'Xoá phiếu':'Huỷ phiếu'}</button></div></form>`;
  m.body.querySelector('[data-close]').onclick=m.close;
  const form=m.body.querySelector('form');if(!form)return;
  form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('[type="submit"]');if(b.disabled)return;b.disabled=true;
    try{const who={reason:new FormData(form).get('reason'),by:c.username||'',at:new Date().toISOString()};
      const {data}=await c.updateSpace(spaceId,next=>del?deleteDoc(next,doc.id,who):cancelDoc(next,doc.id,who));
      if(kind==='sale'&&doc.receiptSpace)await syncSaleReceipts({...c,scope:spaceId,getState:()=>data},[doc.id]);
      debtChanged();m.close();c.render?.();c.toast?.(`Đã ${del?'xoá':'huỷ'} ${LABEL[kind]} ${no}`);done?.();
    }catch(err){form.querySelector('[data-error]').textContent=err.message}finally{b.disabled=false}};
}

// Hành động cho popup chứng từ và các bảng: phiếu nằm ở kho spaceId.
export function docActions(c,spaceId,done){
  if(c?.readonly||!c?.updateSpace||!spaceId)return {};
  return {cancelDoc:d=>openDocAction(c,spaceId,d,'cancel',done),...(isAdminUser(c)?{deleteDoc:d=>openDocAction(c,spaceId,d,'delete',done)}:{})};
}

// Hoá đơn / phiếu trả nằm ở kho khác kho đang mở (xem từ popup công nợ gộp): nút Sửa chuyển sang kho đó
// rồi mở form sửa (app.js openInSpace, nhớ việc cần mở qua lần tải lại trang).
const KHO_NAME={giay:'Kho giấy',nep:'Kho nẹp',khac:'Kho khác'};
export function remoteEdit(c,spaceId){
  if(c?.readonly||!c?.openInSpace||!spaceId||spaceId===c.scope||!KHO_NAME[spaceId])return {};
  const go=intent=>{if(confirm(`Chứng từ này thuộc ${KHO_NAME[spaceId]}. Chuyển sang ${KHO_NAME[spaceId]} để sửa?`))c.openInSpace(spaceId,intent)};
  return {editSale:id=>go({editSale:id}),editReturn:id=>go({editReturn:id})};
}
