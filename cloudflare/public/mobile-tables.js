// Bảng gọn trên điện thoại (≤ 760px): bảng rộng hơn màn hình thì ẩn bớt cột (ẩn cột chữ ở giữa trước, giữ cột
// đầu và các cột số như Nhập / Xuất / Tồn / Thành tiền lâu nhất). Dòng có cột bị ẩn hiện dấu ›; bấm vào dòng
// để xem đủ mọi cột trong cửa sổ, nút trong cửa sổ bấm được như nút gốc. Bảng có ô nhập liệu thì bỏ qua.
import {modal} from './compact-ui.js';
const PHONE=window.matchMedia('(max-width: 760px)');
const MAX=24,KEY=/tồn|nhập|xuất|thành tiền|số lượng|^sl$|còn nợ|nợ|phải thu|doanh số|số tiền|tổng|thu|chi|dự kiến/i;
const tables=()=>document.querySelectorAll('table.data-table');
// Chứng từ, Dòng tiền dự kiến, bảng khách hàng / NCC và bảng công nợ: giữ đủ cột như máy tính, kéo ngang để xem.
const skip=t=>t.matches('#doc-list,#fc-cash,.customer-table,.debt-table,.debt-space-table,[data-mt-off]')||t.closest('.a5-sheet,#print-root,.print-only')||t.querySelector('tbody input:not([type=checkbox]),tbody select,tbody textarea,td[data-label]');
// Gán số cột (tính cả colspan) cho từng ô; ô gộp nhiều cột không bị ẩn.
function label(t){for(const tr of t.rows){let i=0;for(const c of tr.cells){const span=c.colSpan||1;if(span===1&&i<MAX)c.dataset.mtc=String(i);else delete c.dataset.mtc;i+=span}}}
function reset(t){delete t.dataset.mtFirst;for(let i=0;i<MAX;i++)t.classList.remove('mt-h'+i);t.classList.remove('mt-collapsed');t.__mtHidden=[]}
const wide=t=>{const box=t.parentElement,w=Math.min(box?box.clientWidth:innerWidth,document.documentElement.clientWidth-8);return t.scrollWidth>w+2};
function fit(t){
  reset(t);if(!PHONE.matches||skip(t)||!t.offsetParent)return;
  if(!wide(t))return;
  label(t);
  const head=[...(t.tHead?.rows[t.tHead.rows.length-1]?.cells||t.rows[0]?.cells||[])];let n=0;const names=[];for(const c of head){const x=c.cloneNode(true);x.querySelectorAll('.tt-ui,[data-tt-out]').forEach(e=>e.remove());const nm=(x.textContent||'').replace(/[⏷⏶▲▼↑↓⇅]/g,'').trim();for(let k=0;k<(c.colSpan||1);k++)names[n+k]=nm;n+=c.colSpan||1}
  n=Math.min(n,MAX);
  const money=i=>{const td=t.tBodies[0]?.querySelector(`td[data-mtc="${i}"]`);return td?.classList.contains('money')||/^[−\-\d.,\s₫đ%—]+$/.test((td?.textContent||'').trim())};
  const stt=/^(stt|#|tt)$/i.test(names[0]||''),ident=i=>/^(tên|khách hàng|nhà cung cấp|ncc|chứng từ|hoá đơn|hóa đơn|mã hàng)/i.test(names[i]||'');
  const idx=[...Array(n).keys()].slice(stt?0:1),plain=idx.filter(i=>!KEY.test(names[i]||'')&&!money(i)&&!ident(i)).reverse(),num=idx.filter(i=>!plain.includes(i)&&!KEY.test(names[i]||'')),key=idx.filter(i=>KEY.test(names[i]||''));
  // Cột quan trọng giữ lâu nhất: tồn / còn nợ / thành tiền (hạng 3) > nhập, xuất, số lượng, thu, chi (hạng 2) > còn lại.
  const rank=h=>/^tồn( kho| chung| cuối| cuối kỳ)?$|còn nợ|nợ cuối|thành tiền|tổng tiền|số tiền/i.test(h)?3:/nhập|xuất|số lượng|^sl$|thu|chi|doanh/i.test(h)&&!/pallet/i.test(h)?2:1;
  // Tên hàng đã hiện dưới mã (chữ nhỏ .m-name) thì cột Tên hàng ẩn trước tiên.
  const dup=t.querySelector('.m-name')?idx.filter(i=>/^tên hàng/i.test(names[i]||'')):[];
  const order=[...dup,...plain.filter(i=>!dup.includes(i)),...num.filter(i=>!ident(i)),...[1,2].flatMap(k=>key.filter(i=>rank(names[i]||'')===k)),...idx.filter(i=>ident(i)&&!dup.includes(i)),...key.filter(i=>rank(names[i]||'')===3)];
  const hidden=[];t.classList.add('mt-collapsed'); // bỏ min-width cố định của bảng để cột ẩn thật sự làm bảng hẹp lại
  for(const i of order){if(n-hidden.length<=2)break;t.classList.add('mt-h'+i);hidden.push(i);if(!wide(t))break}
  t.__mtHidden=hidden;t.__mtNames=names;if(!hidden.length)t.classList.remove('mt-collapsed');else t.dataset.mtFirst=String([...Array(n).keys()].find(i=>!hidden.includes(i))??0);
}
function openRow(t,tr){
  const names=t.__mtNames||[],cells=[...tr.cells].filter(c=>c.dataset.mtc!==undefined);if(!cells.length)return;
  const head=cells.find(c=>/^(tên|khách hàng|nhà cung cấp|ncc|chứng từ|hoá đơn|hóa đơn|mã)/i.test(names[Number(c.dataset.mtc)]||''))||cells.find(c=>!/^(stt|#|tt)$/i.test(names[Number(c.dataset.mtc)]||''))||cells[0],first=(head.textContent||'').trim().replace(/\s+/g,' ').slice(0,60);
  const m=modal(first||'Chi tiết dòng');m.root.querySelector('.commerce-dialog')?.classList.add('mt-dialog');
  const dl=document.createElement('dl');dl.className='mt-detail';
  for(const c of cells){const i=Number(c.dataset.mtc),dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=names[i]||'';
    const clone=c.cloneNode(true);clone.querySelectorAll('[id]').forEach(x=>x.removeAttribute('id'));dd.append(...clone.childNodes);
    const orig=[...c.querySelectorAll('button,a,input,select')],copies=[...dd.querySelectorAll('button,a,input,select')];
    copies.forEach((x,k)=>{const o=orig[k];if(!o)return;x.addEventListener('click',e=>{e.preventDefault();m.close();o.click()})});
    if(!(dd.textContent||'').trim()&&!copies.length)continue;dl.append(dt,dd)}
  m.body.append(dl);
}
let queued=false;
function run(){queued=false;for(const t of tables()){fit(t);if(!t.__mtBound){t.__mtBound=true;t.addEventListener('click',e=>{if(!t.classList.contains('mt-collapsed'))return;const tr=e.target.closest('tr');if(!tr||tr.parentElement?.tagName!=='TBODY'||tr.onclick||e.target.closest('button,a,input,select,textarea,label,summary,[data-tt]'))return;openRow(t,tr)})}}}
const schedule=()=>{if(!queued){queued=true;requestAnimationFrame(run)}};
export function installMobileTables(){
  new MutationObserver(ms=>{if(!PHONE.matches)return;if(ms.some(m=>m.type==='childList'&&[...m.addedNodes].some(n=>n.nodeType===1&&(n.matches?.('table,tbody,tr,section,div')))))schedule()}).observe(document.body,{childList:true,subtree:true});
  addEventListener('resize',schedule);PHONE.addEventListener?.('change',schedule);schedule();
}
