// Số phiếu: kiểm kê (cân đối tồn kho) dùng KK; phiếu kho khác PN / PX.
export function docPrefix(type,reason){return reason===ADJUSTMENT?'KK':(type==='receipt'?'PN':'PX')}
export function nextDocNo(state,prefix){const n=Math.max(Number(state.periodClose?.floors?.[prefix]||0),...(state.inventoryDocs||[]).map(d=>new RegExp('^'+prefix+'(\\d+)$').exec(d.docNo||'')?.[1]).filter(Boolean).map(Number))+1;return prefix+String(n).padStart(5,'0')}
export const ADJUSTMENT='Cân đối tồn kho';
export const receiptReasons=['Nhập mua hàng','Nhập từ kho khác',ADJUSTMENT];
export const issueReasons=['Xuất huỷ','Xuất cho kho khác','Xuất máy ép',ADJUSTMENT];
export const isPosted=doc=>!doc.status||doc.status==='approved'||doc.status==='posted';
export function prepareWarehouse(doc,old){
  if(old?.reason===ADJUSTMENT&&old.status==='approved')throw Error('Phiếu cân đối đã duyệt không được sửa. Hãy tạo phiếu cân đối mới.');
  if(old?.reason===ADJUSTMENT&&doc.reason!==ADJUSTMENT)throw Error('Không được đổi lý do của phiếu cân đối.');
  if(!(doc.type==='receipt'?receiptReasons:issueReasons).includes(doc.reason)&&doc.reason!==old?.reason)throw Error('Chọn lý do nhập/xuất hợp lệ.');
  if(doc.reason===ADJUSTMENT){doc.status='pending';delete doc.approvedAt;delete doc.approvedBy;}else doc.status='posted';
  return doc;
}
export function approveWarehouse(state,docId,role){
  if(role!=='admin')throw Error('Chỉ admin được duyệt cân đối tồn kho.');
  const doc=state.inventoryDocs.find(d=>d.id===docId);
  if(!doc||doc.reason!==ADJUSTMENT||doc.status!=='pending')throw Error('Phiếu không ở trạng thái chờ duyệt.');
  // Kiểm kê: sổ kho tự tính số chênh theo tồn ngay trước giờ kiểm kê (warehouse.js), không cần đối chiếu tồn sổ lúc lập.
  doc.status='approved';return doc;
}
