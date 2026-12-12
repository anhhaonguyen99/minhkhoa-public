// Nhãn kho cho chứng từ ở sổ chung ("Sổ quỹ", kho ẩn). Phiếu vẫn lưu ở sổ chung; khi hiện công nợ /
// sổ quỹ theo kho, mỗi phiếu tính vào kho ghi trên phiếu (trường `kho`, chọn khi lập / sửa phiếu).
// Phiếu thu tiền trên hoá đơn: kho của hoá đơn (saleSpace). Phiếu cũ chưa có nhãn: Kho giấy.
export const COMMON='soquy';
export const KHO_LABEL={giay:'Kho giấy',nep:'Kho nẹp',khac:'Kho khác'};
export const KHO_IDS=Object.keys(KHO_LABEL);
export const DEFAULT_KHO='giay';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// Kho tính cho một chứng từ nằm ở spaceId.
export const khoOf=(doc,spaceId)=>spaceId!==COMMON?spaceId:(KHO_LABEL[doc?.saleSpace]?doc.saleSpace:KHO_LABEL[doc?.kho]?doc.kho:DEFAULT_KHO);
export const khoName=id=>KHO_LABEL[id]||id;
// Ô chọn "Ghi cho kho" trong form lập / sửa phiếu.
export const khoField=(selected=DEFAULT_KHO,label='Ghi cho kho')=>`<label>${label}<select name="kho">${KHO_IDS.map(k=>`<option value="${k}" ${k===(KHO_LABEL[selected]?selected:DEFAULT_KHO)?'selected':''}>${esc(KHO_LABEL[k])}</option>`).join('')}</select></label>`;
export const cleanKho=k=>KHO_LABEL[k]?k:DEFAULT_KHO;

// Chạy fn (ghi phiếu vào sổ chung next) rồi gắn nhãn kho cho các phiếu mới tạo.
const COLLS=['cashVouchers','debtAdjustments','supplierEntries'];
export function tagNew(next,kho,fn){
  const ids=new Set(COLLS.flatMap(c=>(next[c]||[]).map(d=>d.id)));
  const result=fn();
  for(const c of COLLS)for(const d of next[c]||[])if(!ids.has(d.id)&&!d.saleSpace)d.kho=cleanKho(kho);
  return result;
}
