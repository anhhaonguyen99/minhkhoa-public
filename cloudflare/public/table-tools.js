// Sort, filter and page any <table data-tt="key">. Works on the rendered rows, so the
// pages keep their own rendering: click a header to sort (lớn → bé, bé → lớn, bỏ sắp xếp),
// ⏷ filters that column, lists longer than 100 rows are split into pages. A row with class
// "product-total-row" leads a group: the rows after it (its pallets) move and hide with it.
// State is kept per table key, so it survives the app re-rendering the page.
const PAGE=100,state=new Map(),NF_VN=new Intl.NumberFormat('vi-VN'),NF_QTY=new Intl.NumberFormat('vi-VN',{maximumFractionDigits:3}),fmt=n=>NF_VN.format(n),fmtQty=n=>NF_QTY.format(n);
// The header is the first <thead> row that is not the totals row (<tr class="tt-sum">).
const headRow=t=>[...(t.tHead?.rows||[])].find(r=>!r.classList.contains('tt-sum'));
// Totals row markup: one cell per column; th with data-sum="money"|"qty" gets the total of the
// rows on screen (filtered), the other cells stay empty. The first cell is the label.
export function sumRow(cols){return `<tr class="tt-sum">${cols.map((c,i)=>i===0?'<th class="tt-sum-label" data-sum-label></th>':`<th class="tt-sum-cell" ${c?`data-sum-col="${c}"`:''}></th>`).join('')}</tr>`}
const st=key=>{if(!state.has(key))state.set(key,{col:-1,dir:0,filters:{},page:1});return state.get(key)};

export function parseCell(text){
  const t=String(text||'').replace(/\s+/g,' ').trim();
  if(!t||t==='—'||t==='-')return null;
  let m=/^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t);if(m)return Number(m[3]+m[2].padStart(2,'0')+m[1].padStart(2,'0'));
  m=/^(-?\d{1,3}(?:\.\d{3})*|-?\d+)(,\d+)?(?:\s*(?:₫|đ|[A-Za-zÀ-ỹ]+))?$/.exec(t.replace(/^[−–]/,'-'));
  if(m)return Number(m[1].replace(/\./g,'')+(m[2]?'.'+m[2].slice(1):''));
  return undefined;
}
const cellText=(row,i)=>{const c=row.cells[i];if(!c)return '';const clone=c.cloneNode(true);clone.querySelectorAll('.tt-ui,small,.chip').forEach(x=>x.remove());return clone.textContent.replace(/[▸▾]/g,'').trim()};

function groupsOf(rows,grouped){
  if(!grouped)return rows.map(r=>[r]);
  const out=[];for(const r of rows){if(r.classList.contains('product-total-row')||!out.length)out.push([r]);else out.at(-1).push(r)}return out;
}
function matches(value,text,f){
  if(!f)return true;
  if(f.vals)return f.vals.includes(text);
  if(f.op){const v=value??0;return f.op==='gt'?v>0:f.op==='lt'?v<0:f.op==='eq'?v===0:f.op==='ne'?v!==0:true}
  return text.toLocaleLowerCase('vi').includes(String(f.text||'').toLocaleLowerCase('vi'));
}

function apply(table){
  const key=table.dataset.tt,s=st(key),tbody=table.tBodies[0];if(!tbody)return;
  const rows=tbody.__ttOrig||[];const grouped=rows.some(r=>r.classList.contains('product-total-row'));
  const groups=groupsOf(rows,grouped),numeric=table.__ttNumeric||[];
  let visible=groups.filter(g=>Object.entries(s.filters).every(([i,f])=>matches(parseCell(cellText(g[0],+i)),cellText(g[0],+i),f)));
  if(s.col>=0&&s.dir){
    const i=s.col,num=numeric[i],key=g=>num?parseCell(cellText(g[0],i)):cellText(g[0],i);
    visible=visible.map((g,n)=>({g,n,k:key(g)})).sort((a,b)=>{
      if(a.k==null&&b.k==null)return a.n-b.n;if(a.k==null)return 1;if(b.k==null)return -1;
      const d=num?a.k-b.k:String(a.k).localeCompare(String(b.k),'vi',{numeric:true});return d?d*s.dir:a.n-b.n;
    }).map(x=>x.g);
  }
  const pages=Math.max(1,Math.ceil(visible.length/PAGE));s.page=Math.min(Math.max(1,s.page),pages);
  const shown=new Set(visible.slice((s.page-1)*PAGE,s.page*PAGE).flat()),kept=new Set(visible.flat());
  const order=[...visible.flat(),...rows.filter(r=>!kept.has(r))];
  table.__ttBusy=true;
  for(const r of order){tbody.append(r);r.hidden=!shown.has(r);if(kept.has(r))delete r.dataset.ttOut;else r.dataset.ttOut='1'}
  table.__ttBusy=false;
  // header state
  const hr=headRow(table);
  [...hr.cells].forEach((th,i)=>{const a=th.querySelector('.tt-arrow');if(a)a.textContent=s.col===i&&s.dir?(s.dir>0?' ▲':' ▼'):'';th.classList.toggle('tt-sorted',s.col===i&&!!s.dir);th.classList.toggle('tt-filtered',!!s.filters[i])});
  // totals row above the header: sums of the rows on screen
  const sumEl=table.tHead?.querySelector('tr.tt-sum');
  if(sumEl){const heads=visible.map(g=>g[0]);
    [...hr.cells].forEach((th,i)=>{const kind=th.dataset.sum;const cell=sumEl.cells[i];if(!cell||!kind)return;
      const vals=heads.map(r=>parseCell(cellText(r,i))).filter(v=>typeof v==='number');const total=vals.reduce((a,b)=>a+b,0);
      // data-sum-unit="<cột ĐVT>": cộng riêng từng đơn vị (không phân biệt hoa / thường), mỗi đơn vị một dòng.
      if(th.dataset.sumUnit!==undefined){const u=Number(th.dataset.sumUnit),by=new Map();for(const r of heads){const v=parseCell(cellText(r,i));if(typeof v!=='number')continue;const k=cellText(r,u).toLocaleUpperCase('vi')||'—';by.set(k,(by.get(k)||0)+v)}
        cell.innerHTML=[...by].sort((a,b)=>b[1]-a[1]).map(([k,v])=>`<span class="tt-unit-sum">${fmtQty(v)} ${k.replace(/[&<>]/g,'')}</span>`).join('')||'—';cell.title=`${fmt(vals.length)} dòng có số`;return}
      cell.textContent=kind==='money'?fmt(total)+' ₫':fmtQty(total);cell.title=`${fmt(vals.length)} dòng có số`});
    const label=sumEl.querySelector('[data-sum-label]');if(label)label.innerHTML=`Tổng<small>${fmt(heads.length)} dòng${Object.keys(s.filters).length?' · đang lọc':''}</small>`;
  }
  // pager + empty notice
  let pager=table.parentElement.querySelector(':scope > .tt-pager');
  const filtered=Object.keys(s.filters).length;
  if(pages>1||filtered){
    if(!pager){pager=document.createElement('div');pager.className='tt-pager tt-ui';table.after(pager)}
    const from=visible.length?(s.page-1)*PAGE+1:0,to=Math.min(s.page*PAGE,visible.length);
    pager.innerHTML=`<span>${visible.length?`${fmt(from)}–${fmt(to)} / ${fmt(visible.length)} dòng`:'Không có dòng nào khớp bộ lọc'}${filtered?` · đang lọc ${filtered} cột <button type="button" class="link-btn" data-tt-clear>Bỏ lọc</button>`:''}</span>${pages>1?`<span class="tt-nav"><button type="button" class="btn outline small" data-tt-page="1" ${s.page===1?'disabled':''}>«</button><button type="button" class="btn outline small" data-tt-page="${s.page-1}" ${s.page===1?'disabled':''}>‹ Trước</button><label>Trang <input type="number" min="1" max="${pages}" value="${s.page}" data-tt-goto> / ${fmt(pages)}</label><button type="button" class="btn outline small" data-tt-page="${s.page+1}" ${s.page===pages?'disabled':''}>Sau ›</button><button type="button" class="btn outline small" data-tt-page="${pages}" ${s.page===pages?'disabled':''}>»</button></span>`:''}`;
    pager.querySelectorAll('[data-tt-page]').forEach(b=>b.onclick=()=>{s.page=Number(b.dataset.ttPage);apply(table);table.scrollIntoView({block:'nearest'})});
    const go=pager.querySelector('[data-tt-goto]');if(go)go.onchange=()=>{s.page=Number(go.value)||1;apply(table)};
    const clear=pager.querySelector('[data-tt-clear]');if(clear)clear.onclick=()=>{s.filters={};s.page=1;apply(table)};
  }else pager?.remove();
}

function openFilter(table,i,th){
  document.querySelectorAll('.tt-pop').forEach(x=>x.remove());
  const s=st(table.dataset.tt),num=table.__ttNumeric[i]&&!table.__ttDate?.[i],f=s.filters[i]||{};
  if(!num)return openValueFilter(table,i,th,s,f);
  const pop=document.createElement('div');pop.className='tt-pop tt-ui';
  pop.innerHTML=num?`<b>Lọc ${th.__ttLabel}</b>${[['','Tất cả'],['gt','Lớn hơn 0'],['eq','Bằng 0'],['lt','Nhỏ hơn 0 (âm)'],['ne','Khác 0']].map(([v,l])=>`<label><input type="radio" name="tt-op" value="${v}" ${(f.op||'')===v?'checked':''}> ${l}</label>`).join('')}`
    :`<b>Lọc ${th.__ttLabel}</b><input type="search" placeholder="Có chứa…" value="${String(f.text||'').replace(/"/g,'&quot;')}"><div class="tt-pop-actions"><button type="button" class="btn outline small" data-tt-x>Bỏ</button><button type="button" class="btn primary small" data-tt-ok>Lọc</button></div>`;
  document.body.append(pop);
  const r=th.getBoundingClientRect();pop.style.top=(r.bottom+window.scrollY+4)+'px';pop.style.left=Math.max(8,Math.min(r.left+window.scrollX,window.scrollX+document.documentElement.clientWidth-pop.offsetWidth-8))+'px';
  const set=v=>{if(v)s.filters[i]=v;else delete s.filters[i];s.page=1;pop.remove();apply(table)};
  if(num)pop.querySelectorAll('input').forEach(x=>x.onchange=()=>set(x.value?{op:x.value}:null));
  else{const input=pop.querySelector('input');input.focus();input.onkeydown=e=>{if(e.key==='Enter')set(input.value.trim()?{text:input.value.trim()}:null);if(e.key==='Escape')pop.remove()};pop.querySelector('[data-tt-ok]').onclick=()=>set(input.value.trim()?{text:input.value.trim()}:null);pop.querySelector('[data-tt-x]').onclick=()=>set(null)}
  setTimeout(()=>document.addEventListener('click',function close(e){if(!pop.contains(e.target)&&e.target!==th.querySelector('.tt-filter')){pop.remove();document.removeEventListener('click',close)}}),0);
}

// Lọc như Excel: danh sách các giá trị của cột (theo các dòng còn lại sau lọc các cột khác),
// ô tìm, "Chọn tất cả", tick từng giá trị; OK áp dụng.
function openValueFilter(table,i,th,s,f){
  const rows=table.tBodies[0].__ttOrig||[],grouped=rows.some(r=>r.classList.contains('product-total-row'));
  const others=groupsOf(rows,grouped).filter(g=>Object.entries(s.filters).every(([j,x])=>+j===i||matches(parseCell(cellText(g[0],+j)),cellText(g[0],+j),x)));
  const count=new Map();for(const g of others){const t=cellText(g[0],i);count.set(t,(count.get(t)||0)+1)}
  const date=table.__ttDate?.[i],vals=[...count.keys()].sort((a,b)=>date?(parseCell(b)??0)-(parseCell(a)??0):a.localeCompare(b,'vi',{numeric:true}));
  const on=new Set(f.vals||vals);const esc=t=>String(t).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const pop=document.createElement('div');pop.className='tt-pop tt-pop-list tt-ui';
  pop.innerHTML=`<b>Lọc ${esc(th.__ttLabel)}</b><input type="search" placeholder="Tìm…"><label class="tt-all"><input type="checkbox" data-tt-all> (Chọn tất cả)</label><div class="tt-vals"></div><div class="tt-pop-actions"><button type="button" class="btn outline small" data-tt-x>Bỏ lọc</button><button type="button" class="btn primary small" data-tt-ok>OK</button></div>`;
  document.body.append(pop);
  const box=pop.querySelector('.tt-vals'),search=pop.querySelector('input[type=search]'),all=pop.querySelector('[data-tt-all]');
  const shown=()=>{const q=search.value.trim().toLocaleLowerCase('vi');return vals.filter(v=>!q||v.toLocaleLowerCase('vi').includes(q))};
  const draw=()=>{const list=shown();box.innerHTML=list.slice(0,1000).map((v,n)=>`<label><input type="checkbox" data-n="${n}" ${on.has(v)?'checked':''}> ${esc(v||'(Trống)')} <small>${count.get(v)}</small></label>`).join('')+(list.length>1000?`<small>… còn ${list.length-1000} giá trị, gõ để tìm</small>`:'');
    box.querySelectorAll('[data-n]').forEach(x=>x.onchange=()=>{const v=list[+x.dataset.n];if(x.checked)on.add(v);else on.delete(v);sync()});sync()};
  const sync=()=>{const list=shown(),n=list.filter(v=>on.has(v)).length;all.checked=n===list.length&&n>0;all.indeterminate=n>0&&n<list.length};
  all.onchange=()=>{for(const v of shown())all.checked?on.add(v):on.delete(v);draw()};
  // Gõ tìm như Excel: chỉ giữ các giá trị khớp ô tìm.
  search.oninput=()=>{const q=search.value.trim();if(q){on.clear();for(const v of shown())on.add(v)}else{on.clear();for(const v of f.vals||vals)on.add(v)}draw()};
  draw();
  const r=th.getBoundingClientRect();pop.style.top=(r.bottom+window.scrollY+4)+'px';pop.style.left=Math.max(8,Math.min(r.left+window.scrollX,window.scrollX+document.documentElement.clientWidth-pop.offsetWidth-8))+'px';
  const set=v=>{if(v)s.filters[i]=v;else delete s.filters[i];s.page=1;pop.remove();apply(table)};
  pop.querySelector('[data-tt-ok]').onclick=()=>{const picked=vals.filter(v=>on.has(v));set(picked.length===vals.length?null:{vals:picked})};
  pop.querySelector('[data-tt-x]').onclick=()=>set(null);
  search.onkeydown=e=>{if(e.key==='Enter')pop.querySelector('[data-tt-ok]').click();if(e.key==='Escape')pop.remove()};search.focus();
  setTimeout(()=>document.addEventListener('click',function close(e){if(!pop.contains(e.target)&&e.target!==th.querySelector('.tt-filter')){pop.remove();document.removeEventListener('click',close)}}),0);
}

function enhance(table){
  const tbody=table.tBodies[0],head=headRow(table);if(!tbody||!head)return;
  const rows=[...tbody.rows].filter(r=>!(r.cells.length===1&&r.cells[0].colSpan>1));
  const known=tbody.__ttOrig,knownSet=tbody.__ttSet;
  const fresh=!known||rows.length!==known.length||rows.some(r=>!knownSet.has(r));
  if(fresh){
    const rowSet=new Set(rows);
    tbody.__ttOrig=[...tbody.rows].filter(r=>rowSet.has(r));tbody.__ttSet=new Set(tbody.__ttOrig);
    const grouped=tbody.__ttOrig.some(x=>x.classList.contains('product-total-row'));
    const heads=grouped?tbody.__ttOrig.filter(r=>r.classList.contains('product-total-row')):tbody.__ttOrig;
    table.__ttNumeric=[...head.cells].map((_,i)=>{const vals=heads.map(r=>parseCell(cellText(r,i))).filter(v=>v!==null);return vals.length>0&&vals.filter(v=>v!==undefined).length>=vals.length*0.8});
    table.__ttDate=[...head.cells].map((_,i)=>heads.some(r=>/^\d{1,2}\/\d{1,2}\/\d{4}/.test(cellText(r,i))));
  }
  [...head.cells].forEach((th,i)=>{
    const label=th.textContent.trim();
    if(table.__ttNumeric[i]&&!table.__ttDate?.[i])th.classList.add('money');
    if(th.__tt||!label||th.dataset.ttOff!==undefined)return;th.__tt=true;th.__ttLabel=label;
    th.classList.add('tt-th');th.title='Bấm để sắp xếp · ⏷ để lọc';
    th.insertAdjacentHTML('beforeend','<span class="tt-arrow tt-ui"></span><button type="button" class="tt-filter tt-ui" aria-label="Lọc cột '+label.replace(/"/g,'')+'">⏷</button>');
    th.onclick=e=>{if(e.target.closest('.tt-filter'))return openFilter(table,i,th);const s=st(table.dataset.tt);if(s.col!==i){s.col=i;s.dir=table.__ttNumeric[i]?-1:1}else s.dir=s.dir===(table.__ttNumeric[i]?-1:1)?-s.dir:0;s.page=1;apply(table)};
  });
  if(fresh||!table.__ttDone){table.__ttDone=true;apply(table)}
}

export function enhanceTables(root=document){root.querySelectorAll('table[data-tt]').forEach(t=>{if(!t.__ttBusy)enhance(t)})}

// Watch the app: tables are re-rendered often (innerHTML), so enhance after each change.
export function startTableTools(root=document.body){
  let queued=false;
  new MutationObserver(()=>{if(queued)return;queued=true;requestAnimationFrame(()=>{queued=false;enhanceTables(root);topScrollbars(root)})}).observe(root,{childList:true,subtree:true});
  enhanceTables(root);topScrollbars(root);
  window.addEventListener('resize',()=>topScrollbars(root));
}

// Bảng rộng hơn màn hình (trang Khách hàng, Hàng hoá, Chứng từ, popup…): thêm thanh kéo ngang ở
// trên bảng, chạy cùng thanh kéo dưới đáy, để không phải cuộn xuống cuối bảng mới kéo ngang được.
const WIDE='.customer-table-wrap,.data-card,.commerce-table,.purchase-table-wrap';
export function topScrollbars(root=document){
  root.querySelectorAll(WIDE).forEach(box=>{
    if(box.closest('.hscroll-top')||!box.querySelector(':scope table, :scope > * > table'))return;
    let bar=box.previousElementSibling?.classList.contains('hscroll-top')?box.previousElementSibling:null;
    const wide=box.scrollWidth>box.clientWidth+4&&box.clientWidth>0;
    if(!wide){if(bar)bar.hidden=true;return}
    if(!bar){bar=document.createElement('div');bar.className='hscroll-top tt-ui';bar.innerHTML='<div></div>';box.before(bar);
      let lock=false;bar.onscroll=()=>{if(lock)return;lock=true;box.scrollLeft=bar.scrollLeft;lock=false};
      box.addEventListener('scroll',()=>{if(lock)return;lock=true;bar.scrollLeft=box.scrollLeft;lock=false},{passive:true})}
    bar.hidden=false;bar.style.width=box.clientWidth+'px';bar.firstChild.style.width=box.scrollWidth+'px';bar.scrollLeft=box.scrollLeft;
  });
}

// Copy of a table for Excel export: rows removed by a filter and the sort/filter
// controls are left out; rows on other pages are kept.
export function exportableTable(table){
  const copy=table.cloneNode(true);copy.querySelectorAll('.tt-ui').forEach(x=>x.remove());copy.querySelectorAll('[data-tt-out]').forEach(x=>x.remove());copy.querySelectorAll('tr[hidden]').forEach(x=>x.hidden=false);
  // Chữ chỉ hiện trên điện thoại (VD tên hàng dưới mã) không đưa vào file; số kiểu Việt Nam (1.234,5 ₫) ghi thành số thật.
  copy.querySelectorAll('.m-only').forEach(x=>x.remove());copy.querySelectorAll('button').forEach(b=>{for(const n of b.childNodes)if(n.nodeType===3)n.nodeValue=n.nodeValue.replace(/^\s*[▸▾]\s*/,'')});
  for(const c of copy.querySelectorAll('td,th')){const t=(c.textContent||'').trim().replace(/\s*(₫|đ)$/,'');if(/^[-−]?\d{1,3}(\.\d{3})*(,\d+)?$/.test(t)&&!/^0\d/.test(t)){c.dataset.t='n';c.dataset.v=String(Number(t.replace('−','-').replaceAll('.','').replace(',','.')))}}
  return copy;
}
