// Điện thoại (≤ 760px), kiểu app KiotViet: đầu trang chỉ còn tiêu đề + nút chính + nút "⋯" (các nút còn lại
// nằm trong bảng chọn), bộ lọc của trang thu vào nút biểu tượng phễu (bấm để mở / đóng, nhớ theo trang).
// Không đổi chỗ các nút gốc: chỉ ẩn bằng CSS, nút trong bảng chọn bấm hộ nút gốc.
import {modal} from './compact-ui.js';
const PHONE=window.matchMedia('(max-width: 760px)');
const open=new Map();let viewKey='';
const FILTER_ICON='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>';
const visible=el=>!el.hidden&&getComputedStyle(el).display!=='none';

function menu(head,btns){
  const m=modal('Thao tác');m.root.querySelector('.commerce-dialog')?.classList.add('mc-sheet');
  const box=document.createElement('div');box.className='mc-menu';
  for(const b of btns){const x=document.createElement('button');x.type='button';x.className='mc-menu-item';x.textContent=(b.textContent||b.title||'').trim();x.onclick=()=>{m.close();b.click()};box.append(x)}
  m.body.append(box);
}
export function compactPage(view){
  viewKey=view;
  const app=document.querySelector('#app');if(!app)return;
  const head=app.querySelector('.page-head');
  // Lần chạy trước (màn hình rộng → hẹp hoặc ngược lại): bỏ đánh dấu cũ.
  app.querySelectorAll('.mc-more,.mc-filter-btn').forEach(x=>x.remove());app.querySelectorAll('.mc-hidden').forEach(x=>x.classList.remove('mc-hidden'));app.querySelectorAll('.mc-filters').forEach(x=>x.classList.remove('mc-filters','mc-open'));app.querySelectorAll('.mc-fab').forEach(x=>{x.classList.remove('mc-fab');x.removeAttribute('aria-label')});
  if(!PHONE.matches||!head)return;
  const actions=head.querySelector('.page-actions');
  if(actions){const btns=[...actions.querySelectorAll(':scope > button, :scope > label.btn, :scope > a.btn')].filter(visible);
    // Nút chính kiểu "＋ Thêm …": thành nút tròn "+" nổi ở góc dưới bên phải.
    const fab=btns.find(b=>b.classList.contains('primary')&&/^[+＋]/.test((b.textContent||'').trim())&&!(b.textContent||'').includes('▾'));
    if(fab){fab.classList.add('mc-fab');fab.setAttribute('aria-label',(fab.textContent||'').replace(/^[+＋]\s*/,'').trim())}
    if(btns.length>2){// Nút chính mở danh sách chọn (▾, VD "＋ Phiếu thu ▾" ở Sổ quỹ) cũng cho vào bảng chọn, xếp cuối.
      const pr=btns.find(b=>b.classList.contains('primary'))||null,keep=pr&&!(pr.textContent||'').includes('▾')?pr:null,rest=[...btns.filter(b=>b!==pr),...(pr&&!keep?[pr]:[])];
      rest.forEach(b=>b.classList.add('mc-hidden'));
      const more=document.createElement('button');more.type='button';more.className='btn outline mc-more';more.setAttribute('aria-label','Thêm thao tác');more.textContent='⋯';more.onclick=()=>menu(head,rest);actions.append(more)}}
  // Bộ lọc đầu tiên của trang (không tính bộ lọc trong cửa sổ).
  const f=[...app.querySelectorAll('.filters')].find(x=>!x.closest('.commerce-overlay,.modal')&&x.querySelectorAll('input,select').length>=2);
  if(f){f.classList.add('mc-filters');if(open.get(view))f.classList.add('mc-open');
    const n=[...f.querySelectorAll('select')].filter(s=>s.selectedIndex>0).length+[...f.querySelectorAll('input[type=search],input:not([type])')].filter(i=>i.value.trim()).length;
    const b=document.createElement('button');b.type='button';b.className='btn outline mc-filter-btn'+(open.get(view)?' on':'');b.setAttribute('aria-label','Bộ lọc');b.setAttribute('aria-expanded',String(!!open.get(view)));
    b.innerHTML=FILTER_ICON+'<span>Bộ lọc</span>'+(n?`<i>${n}</i>`:'');
    b.onclick=()=>{const on=!f.classList.contains('mc-open');open.set(view,on);f.classList.toggle('mc-open',on);b.classList.toggle('on',on);b.setAttribute('aria-expanded',String(on))};
    (actions||head).prepend(b)}
}
PHONE.addEventListener?.('change',()=>compactPage(viewKey));

// Cửa sổ công nợ khách / NCC và Lịch sử phiếu nhập trên điện thoại: bộ lọc (tháng, từ–đến, loại chứng từ, chọn
// nhanh ngày) thu vào 1 nút ghi khoảng ngày đang xem; cụm nút chỉ giữ nút chính, các nút khác vào "⋯".
// Cửa sổ vẽ lại (innerHTML) thì chạy lại; trạng thái mở bộ lọc nhớ theo loại cửa sổ.
const dlgOpen=new Map();
const dmy=v=>v?v.split('-').reverse().join('/'):'';
function compactDialog(body){
  if(!PHONE.matches||body.querySelector(':scope .mc-dlg-filter'))return;
  const dlg=body.closest('.commerce-dialog');if(!dlg)return;
  const kind=dlg.classList.contains('purchase-history-dialog')?'ph':body.querySelector('.debt-bar2 [data-sup-kho]')?'sup':body.querySelector('.debt-bar2')?'debt':'';if(!kind)return;
  const parts=kind==='ph'?[...body.querySelectorAll(':scope > .rp-quick, :scope > .filters')]:[...body.querySelectorAll('.debt-bar2 .filters-row')];
  if(parts.length){
    const dates=parts.flatMap(p=>[...p.querySelectorAll('input[type=date]')]).map(i=>dmy(i.value)).filter(Boolean);
    const extra=parts.flatMap(p=>[...p.querySelectorAll('select')]).filter(s=>s.selectedIndex>0&&!/month/i.test([...s.attributes].map(a=>a.name).join(' '))).map(s=>s.options[s.selectedIndex].text);
    const on=!!dlgOpen.get(kind),b=document.createElement('button');b.type='button';b.className='btn outline mc-dlg-filter'+(on?' on':'');
    b.innerHTML=FILTER_ICON+`<span>${dates.slice(0,2).join(' – ')}${extra.length?' · '+extra.map(x=>x.replace(/[&<>"']/g,'')).join(' · '):''}</span><i>${on?'Ẩn bộ lọc':'Bộ lọc'}</i>`;
    const apply=v=>{parts.forEach(p=>p.classList.toggle('mc-dlg-hide',!v));b.classList.toggle('on',v);b.querySelector('i').textContent=v?'Ẩn bộ lọc':'Bộ lọc'};
    b.onclick=()=>{const v=!dlgOpen.get(kind);dlgOpen.set(kind,v);apply(v)};
    parts[0].before(b);apply(on);
  }
  const cluster=body.querySelector('.debt-act-cluster');
  if(cluster){const btns=[...cluster.querySelectorAll(':scope > button')];
    if(btns.length>2){const keep=btns.find(x=>x.classList.contains('primary'))||btns[0],rest=btns.filter(x=>x!==keep);
      rest.forEach(x=>x.classList.add('mc-hidden'));const more=document.createElement('button');more.type='button';more.className='btn outline mc-more';more.setAttribute('aria-label','Thêm thao tác');more.textContent='⋯';more.onclick=()=>menu(null,rest);cluster.append(more)}}
}
new MutationObserver(ms=>{if(!PHONE.matches)return;const seen=new Set();for(const m of ms){const t=m.target;const body=t.nodeType===1&&(t.matches('.commerce-body')?t:t.closest?.('.commerce-body'));if(body)seen.add(body);for(const n of m.addedNodes)if(n.nodeType===1)n.querySelectorAll?.('.commerce-body').forEach(b=>seen.add(b))}
  seen.forEach(compactDialog)}).observe(document.body,{childList:true,subtree:true});
