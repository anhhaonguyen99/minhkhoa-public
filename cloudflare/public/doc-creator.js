// "Người lập" trên các cửa sổ xem chứng từ — chỉ admin thấy. Lấy theo thứ tự: trường createdBy
// của phiếu (phiếu thu / chi), rồi dòng "Thêm mới" sớm nhất trong Sổ nhật ký có số phiếu này,
// phiếu nhập từ file thì ghi "Nhập từ file". Ô hiện "…" rồi tự điền khi tra xong.
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let src=null;const cache=new Map();
// s: {role, lookup:async no=>tên người lập hoặc ''}
export function setCreatorSource(s){src=s;if(s&&typeof MutationObserver!=='undefined'&&!setCreatorSource.obs){setCreatorSource.obs=new MutationObserver(()=>fillCreators(document));setCreatorSource.obs.observe(document.body,{childList:true,subtree:true})}}
export const showCreator=()=>src?.role==='admin';
// Thẻ chỗ trống (chuỗi rỗng nếu không phải admin).
export function creatorTag(r,cls=''){if(!showCreator()||!r)return '';/* phiếu đổi số (KKN/KKX -> KK): tìm người lập theo số cũ */ const no=r.oldDocNo||r.orderNo||r.docNo||r.no||'';return `<span class="${cls}" data-creator-no="${esc(no)}" data-creator-by="${esc(r.createdBy||'')}" data-creator-imp="${r.importBatch||r.importSource?'1':''}">…</span>`}
export function fillCreators(root){
  if(!showCreator())return;
  for(const el of root.querySelectorAll('[data-creator-no]:not([data-creator-done])')){
    el.dataset.creatorDone='1';const {creatorNo:no,creatorBy:by,creatorImp:imp}=el.dataset;
    if(by){el.textContent=by;continue}
    if(!no||!src.lookup){el.textContent=imp?'Nhập từ file':'—';continue}
    if(!cache.has(no))cache.set(no,src.lookup(no).catch(()=>''));
    cache.get(no).then(name=>{el.textContent=name||(imp?'Nhập từ file':'—')});
  }
}
// Chọn dòng nhật ký: số phiếu đứng riêng (HD132213 không khớp HD132213.01), ưu tiên "Thêm mới".
export function pickCreator(rows,no){
  const re=new RegExp('(^|[^\\w.])'+no.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?![\\w]|\\.\\d)');
  const hit=rows.filter(r=>re.test(r.summary||'')).sort((a,b)=>String(a.at).localeCompare(String(b.at)));
  return (hit.find(r=>r.action==='Thêm mới')||hit[0])?.actor_name||'';
}
