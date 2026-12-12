// Trang "Nhật ký": who did what and when (like KiotViet's activity log). Rows expand to
// show the detail; filters by time, warehouse, employee, feature and text; Excel export.
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const NF_VN=new Intl.NumberFormat('vi-VN'),fmt=n=>NF_VN.format(n);
const today=()=>new Date(Date.now()+7*3600e3).toISOString().slice(0,10);
const monthRange=v=>{const [y,m]=v.split('-').map(Number);return [v+'-01',v+'-'+String(new Date(Date.UTC(y,m,0)).getUTCDate()).padStart(2,'0')]};
export const FEATURES=['Hoá đơn','Trả hàng','Nhập hàng','Xuất kho','Cân đối tồn kho','Kiểm kho / chuyển pallet','Thu / Chi','Công nợ','Khách hàng','Nhà cung cấp','Hàng hoá'];
const PAGE=100;
function time(t){const f=new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).formatToParts(new Date(t)),g=k=>f.find(x=>x.type===k)?.value||'';return `${g('day')}/${g('month')}/${g('year')} ${g('hour')}:${g('minute')}`}

const ui={from:today().slice(0,8)+'01',to:today(),scope:'',actor:'',feature:'',search:'',page:1,open:new Set(),result:null,loading:false,error:'',key:'',names:new Set()};

export function activityPage(c){
  return `<section class="page activity-page"><div class="page-head"><div><h1>Nhật ký thao tác</h1><p>Ai đã làm gì, lúc nào · ${esc(c.name||'')}</p></div><div class="page-actions"><button type="button" class="btn outline" data-act-export>Xuất Excel</button></div></div><div id="activity-root"></div></section>`;
}

export function bindActivity(c){
  const root=document.querySelector('#activity-root');if(!root||!c.activity)return;
  const spaces=c.activity.spaces();
  if(!ui.scope)ui.scope=spaces.length>1?'*':c.scope; // phiếu công nợ ở sổ chung: mặc định xem tất cả kho
  const scopeIds=()=>ui.scope==='*'?spaces.map(s=>s.id):[ui.scope];
  const filters=()=>({spaceIds:scopeIds(),from:ui.from,to:ui.to,actor:ui.actor,feature:ui.feature,search:ui.search});
  const load=async()=>{ui.loading=true;ui.error='';draw();const key=JSON.stringify([filters(),ui.page]);ui.key=key;
    try{const r=await c.activity.query({...filters(),page:ui.page,size:PAGE});if(ui.key!==key)return;ui.result=r;r.rows.forEach(x=>x.actor_name&&ui.names.add(x.actor_name))}
    catch(e){ui.error=e.message}finally{if(ui.key===key){ui.loading=false;draw()}}};
  const draw=()=>{
    const r=ui.result,rows=r?.rows||[],pages=Math.max(1,Math.ceil((r?.total||0)/PAGE)),scopeName=id=>spaces.find(s=>s.id===id)?.name||id;
    root.innerHTML=`<div class="activity-layout"><aside class="activity-filters">
      <label>Kho<select data-act="scope">${spaces.length>1?`<option value="*" ${ui.scope==='*'?'selected':''}>Tất cả kho</option>`:''}${spaces.map(s=>`<option value="${esc(s.id)}" ${ui.scope===s.id?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>
      <label>Tháng<input type="month" data-act="month" value="${ui.from.slice(0,7)===ui.to.slice(0,7)&&ui.from.endsWith('-01')?ui.from.slice(0,7):''}"></label>
      <label>Từ ngày<input type="date" data-act="from" value="${esc(ui.from)}"></label><label>Đến ngày<input type="date" data-act="to" value="${esc(ui.to)}"></label>
      <div class="activity-quick"><button type="button" class="btn mini outline" data-quick="today">Hôm nay</button><button type="button" class="btn mini outline" data-quick="7">7 ngày</button><button type="button" class="btn mini outline" data-quick="month">Tháng này</button></div>
      <label>Nhân viên<input list="act-names" data-act="actor" value="${esc(ui.actor)}" placeholder="Tất cả"><datalist id="act-names">${[...ui.names].map(n=>`<option value="${esc(n)}">`).join('')}</datalist></label>
      <label>Tính năng<select data-act="feature"><option value="">Tất cả</option>${FEATURES.map(f=>`<option ${ui.feature===f?'selected':''}>${esc(f)}</option>`).join('')}</select></label>
      <label>Tìm trong nội dung<input type="search" data-act="search" value="${esc(ui.search)}" placeholder="Số chứng từ, tên khách…"></label>
      <button type="button" class="btn primary" data-act-apply>Lọc</button>
    </aside><div class="activity-main">
      ${ui.error?`<p class="cloud-error">${esc(ui.error)}</p>`:''}
      <div class="data-card"><table class="data-table activity-table"><thead><tr><th>Nhân viên</th><th>Tính năng</th><th>Thao tác</th><th>Thời gian</th>${ui.scope==='*'?'<th>Kho</th>':''}<th>Chi tiết</th></tr></thead><tbody>
      ${ui.loading&&!rows.length?`<tr><td colspan="6">Đang tải…</td></tr>`:rows.map(x=>{const open=ui.open.has(String(x.id)),text=x.detail?.text;return `<tr class="act-row${open?' open':''}${text?' has-detail':''}" data-act-row="${x.id}"><td>${esc(x.actor_name)}</td><td>${esc(x.feature)}</td><td><span class="act-badge act-${esc({'Thêm mới':'add','Xoá':'del','Cập nhật':'upd','Duyệt':'ok'}[x.action]||'other')}">${esc(x.action)}</span></td><td>${time(x.at)}</td>${ui.scope==='*'?`<td>${esc(scopeName(x.scope))}</td>`:''}<td>${text?`<span class="act-caret">${open?'▾':'▸'}</span> `:''}${esc(x.summary)}</td></tr>${open&&text?`<tr class="act-detail"><td colspan="${ui.scope==='*'?6:5}"><pre>${esc(text)}</pre></td></tr>`:''}`}).join('')||`<tr><td colspan="6">${ui.loading?'Đang tải…':'Chưa có thao tác nào trong khoảng này.'}</td></tr>`}
      </tbody></table>
      <div class="tt-pager"><span>${r?`${fmt(r.total)} thao tác${r.capped?' (khi xem tất cả kho chỉ xem được 1.000 dòng mới nhất, hãy lọc hẹp hơn)':''}`:''}${ui.loading&&rows.length?' · đang tải…':''}</span>${pages>1?`<span class="tt-nav"><button type="button" class="btn outline small" data-act-page="${ui.page-1}" ${ui.page<=1?'disabled':''}>‹ Trước</button> Trang ${ui.page} / ${fmt(pages)} <button type="button" class="btn outline small" data-act-page="${ui.page+1}" ${ui.page>=pages?'disabled':''}>Sau ›</button></span>`:''}</div></div>
      <p class="muted">Bấm vào một dòng để xem chi tiết. Nhật ký ghi tự động mỗi lần lưu dữ liệu, bắt đầu từ bản cập nhật này.</p>
    </div></div>`;
    const v=sel=>root.querySelector(`[data-act="${sel}"]`);
    v('month').onchange=e=>{if(!e.target.value)return;[ui.from,ui.to]=monthRange(e.target.value);ui.page=1;load()};
    v('scope').onchange=e=>{ui.scope=e.target.value;ui.page=1;load()};
    v('feature').onchange=e=>{ui.feature=e.target.value;ui.page=1;load()};
    v('search').onkeydown=e=>{if(e.key==='Enter')root.querySelector('[data-act-apply]').click()};
    root.querySelector('[data-act-apply]').onclick=()=>{const f=v('from').value,t=v('to').value;if(!f||!t||f>t)return c.toast('Khoảng ngày không hợp lệ');Object.assign(ui,{from:f,to:t,actor:v('actor').value.trim(),search:v('search').value.trim(),page:1});load()};
    root.querySelectorAll('[data-quick]').forEach(b=>b.onclick=()=>{const t=today(),q=b.dataset.quick;ui.to=t;ui.from=q==='today'?t:q==='7'?new Date(Date.now()+7*3600e3-6*864e5).toISOString().slice(0,10):t.slice(0,8)+'01';ui.page=1;load()});
    root.querySelectorAll('[data-act-page]').forEach(b=>b.onclick=()=>{ui.page=Number(b.dataset.actPage);load()});
    root.querySelectorAll('[data-act-row]').forEach(tr=>tr.onclick=()=>{const id=tr.dataset.actRow;ui.open.has(id)?ui.open.delete(id):ui.open.add(id);draw()});
  };
  document.querySelector('[data-act-export]').onclick=async()=>{
    if(!window.XLSX)return c.toast('Chưa tải được bộ xuất Excel');
    try{const all=[];for(let p=1;p<=50;p++){const r=await c.activity.query({...filters(),page:p,size:1000});all.push(...r.rows);if(r.rows.length<1000||r.capped||all.length>=r.total)break}
      const aoa=[['Nhân viên','Tính năng','Thao tác','Thời gian','Kho','Nội dung','Chi tiết'],...all.map(x=>[x.actor_name,x.feature,x.action,time(x.at),spaces.find(s=>s.id===x.scope)?.name||x.scope,x.summary,x.detail?.text||''])];
      const ws=window.XLSX.utils.aoa_to_sheet(aoa);ws['!cols']=[18,18,12,18,12,70,90].map(wch=>({wch}));const book=window.XLSX.utils.book_new();window.XLSX.utils.book_append_sheet(book,ws,'Nhat ky');
      window.XLSX.writeFile(book,`Nhat-ky-${ui.from}-${ui.to}.xlsx`)}catch(e){c.toast(e.message)}};
  // Re-renders of the app redraw from memory; data is fetched when the page is opened or filtered.
  if(!ui.result&&!ui.loading||bindActivity.fresh)load();else draw();bindActivity.fresh=false;
}
