// Trang Khách hàng: một danh sách chung, số liệu cộng của tất cả kho (cùng cách tính với
// "Công nợ tổng hợp"). Mỗi khách một dòng: cuối kỳ từng kho, nợ đầu kỳ / tăng / giảm / cuối kỳ,
// ngày giao dịch cuối, tổng bán và tổng bán trừ trả hàng. Bấm tên để mở chi tiết (và sửa đầu kỳ).
import {consolidateDebt,openConsolidatedDebt} from './debt-consolidated.js';
import {monthSelect,monthPick,monthOf} from './month-select.js';
import {customerMetrics} from './customer-register.js';
import {gidOf} from './customer-sync.js';
import {sumRow,exportableTable} from './table-tools.js';
import {esc} from './workspace-redesign.js';
import {supplierAllRows,fold,personKey} from './supplier-debt.js';

const NF_VN=new Intl.NumberFormat('vi-VN'),fmt=n=>NF_VN.format(Math.round(Number(n||0)));
const dmy=d=>/^\d{4}-\d{2}-\d{2}$/.test(String(d||''))?`${d.slice(8,10)}/${d.slice(5,7)}/${d.slice(0,4)}`:'—';
const today=()=>new Date(Date.now()+7*3600e3).toISOString().slice(0,10);
const monthRange=v=>{const [y,m]=v.split('-').map(Number);return [v+'-01',v+'-'+String(new Date(Date.UTC(y,m,0)).getUTCDate()).padStart(2,'0')]};
const short=name=>{const t=String(name||'').replace(/^Kho\s+/i,'');return t.charAt(0).toUpperCase()+t.slice(1)};

// spaces: the last load of every warehouse (null until loaded). The open one is read live.
const ui={q:'',from:'',to:'',month:'',onlyActive:true,spaces:null,loading:false,error:'',kho:''}; // kho: '' = tất cả, hoặc giay / nep / khac
function defaultPeriod(){if(!ui.from){ui.from=today().slice(0,8)+'01';ui.to=today();ui.month=ui.from.slice(0,7)}}

// Called when the page is opened again: numbers are reloaded from the server.
export function resetCustomers(){ui.spaces=null;ui.loading=false;ui.error=''}
globalThis.addEventListener?.('mk-debt-changed',()=>{if(!ui.loading)resetCustomers()});

function liveSpaces(c){return (ui.spaces||[]).map(sp=>sp.id===c.scope?{...sp,data:c.getState()}:sp)}

// Per customer over all warehouses: last transaction, total sales, sales less returns.
function totalsByKey(spaces){
  const out=new Map();
  for(const sp of spaces){const s=sp.data||{};
    for(const cu of s.customers||[]){const k=gidOf(cu),m=customerMetrics(s,cu),t=out.get(k)||{last:'',sales:0,net:0};
      if((m.lastDate||'')>t.last)t.last=m.lastDate;t.sales+=m.totalSales;t.net+=m.netSales;out.set(k,t)}}
  return out;
}

// Doanh số trong kỳ theo nhóm hàng (Giấy, Nẹp, Khác = mọi nhóm còn lại), cộng mọi kho, theo khách (gid):
// tiền hàng từng dòng trừ giảm giá hoá đơn chia theo tỉ lệ, trừ hàng trả lại trong kỳ (số giảm nợ chia theo giá trị dòng).
export const SALE_GROUPS=['Giấy','Nẹp','Khác'];
const groupOf=g=>{const f=fold(g||'');return f==='giay'?'Giấy':f==='nep'?'Nẹp':'Khác'};
let groupCache=null;
export function salesByGroup(spaces,from,to){
  const key=spaces.map(s=>s.data).concat([from,to]);if(groupCache&&groupCache.key.length===key.length&&groupCache.key.every((x,i)=>x===key[i]))return groupCache.out;
  const out=new Map(),add=(k,g,v)=>{let t=out.get(k);if(!t)out.set(k,t={Giấy:0,Nẹp:0,Khác:0});t[g]+=v};
  for(const sp of spaces){const s=sp.data||{},prod=new Map((s.products||[]).map(p=>[p.id,p])),cust=new Map((s.customers||[]).map(x=>[x.id,gidOf(x)]));
    const split=(k,lines,price,amount)=>{const vals=lines.map(l=>Number(l.qty||0)*Number(price(l)||0)),sum=vals.reduce((a,b)=>a+b,0);if(!sum){if(amount)add(k,groupOf(prod.get(lines[0]?.productId)?.group),amount);return}lines.forEach((l,i)=>add(k,groupOf(prod.get(l.productId)?.group),amount*vals[i]/sum))};
    for(const o of s.orders||[]){if(o.status==='cancelled'||o.date<from||o.date>to)continue;const k=cust.get(o.customerId);if(!k)continue;const goods=(o.lines||[]).reduce((n,l)=>n+Number(l.qty||0)*Number(l.unitPrice||0),0);split(k,o.lines||[],l=>l.unitPrice,goods-Number(o.discount||0))}
    for(const d of s.inventoryDocs||[]){if(!(d.returnOrderId||d.returnSource)||d.status==='cancelled'||d.date<from||d.date>to)continue;const k=cust.get(d.customerId);if(!k)continue;split(k,d.lines||[],l=>l.unitPrice??l.unitCost,-Number(d.creditAmount||0))}}
  groupCache={key,out};return out;
}

function build(c){
  // Lọc kho: công nợ chỉ tính phần của kho đó (gồm phiếu sổ chung ghi cho kho đó), doanh số / tổng bán chỉ của kho đó.
  const spaces=liveSpaces(c),res=consolidateDebt(spaces,ui.from,ui.to,ui.kho),cols=res.spaces,mine=ui.kho?spaces.filter(s=>s.id===ui.kho):spaces;
  const totals=totalsByKey(mine),q=ui.q.trim().toLocaleLowerCase('vi');
  const rows=res.rows.filter(r=>(!ui.onlyActive||r.count||Math.abs(r.opening)>0.5||Math.abs(r.closing)>0.5)&&(!q||`${r.code} ${r.name} ${r.phone}`.toLocaleLowerCase('vi').includes(q)));
  // Customers that are also suppliers (same name): what we owe them.
  const owe=new Map(supplierAllRows(spaces).map(r=>[personKey(r.name),r.closing])); // tên giống hệt kể cả dấu
  return {cols,rows,totals,owe,groups:salesByGroup(mine,ui.from,ui.to)};
}

function bodyHtml(c){
  const {rows,totals,owe,groups}=build(c);
  return rows.map((r,i)=>{const t=totals.get(r.key)||{last:'',sales:0,net:0},sup=owe.get(personKey(r.name));
    return `<tr><td class="c-stt">${i+1}</td><td class="c-code">${esc(r.code)}</td><td class="c-name"><button type="button" class="link-btn" data-cons-open="${esc(r.key)}">${esc(r.name)}</button>${sup!==undefined?`<span class="dual-chip" title="Khách này cũng là nhà cung cấp (cùng tên). Có thể bù trừ công nợ.">Cũng là NCC · mình phải trả ${fmt(sup)} ₫</span>`:''}</td><td class="money">${fmt(r.opening)} ₫</td><td class="money">${fmt(r.increase)} ₫</td><td class="money">${fmt(r.decrease)} ₫</td><td class="money ${r.closing>0?'debt':''}">${fmt(r.closing)} ₫</td>${SALE_GROUPS.map(g=>{const v=groups.get(r.key)?.[g]||0;return `<td class="money">${v?fmt(v)+' ₫':'—'}</td>`}).join('')}<td class="c-date">${dmy(t.last)}</td><td class="money">${fmt(t.sales)} ₫</td><td class="money">${fmt(t.net)} ₫</td></tr>`;
  }).join('')||`<tr><td colspan="${SALE_GROUPS.length+8}">${ui.loading?'Đang tải số liệu các kho…':'Không tìm thấy khách hàng.'}</td></tr>`;
}

// Toolbar, period filter and the table (rendered inside the Khách hàng page).
export function customersTableHtml(c){
  defaultPeriod();
  if(ui.error)return `<p class="cloud-error">Không tải được số liệu các kho: ${esc(ui.error)}</p>`;
  if(!ui.spaces)return `<p class="customer-import-status">Đang tải số liệu các kho…</p>`;
  const cols=SALE_GROUPS;
  const money=' class="money" data-sum="money"';
  const cells=[null,null,null,'money','money','money','money',...cols.map(()=>'money'),null,'money','money'];
  return `<div class="customer-toolbar"><label class="searchbox"><span>⌕</span><input id="customer-search" placeholder="Tìm mã, tên hoặc điện thoại…" value="${esc(ui.q)}"></label><div class="cust-kho-tabs" role="group" aria-label="Lọc kho" title="Tất cả: cộng mọi kho. Một kho: chỉ số liệu kho đó (gồm phiếu thanh toán, điều chỉnh ghi cho kho này)">${[['','Tất cả'],['giay','Giấy'],['nep','Nẹp'],['khac','Khác']].map(([k,l])=>`<button type="button" class="btn mini ${ui.kho===k?'primary':'outline'}" data-cust-kho="${k}">${l}</button>`).join('')}</div></div>
  <div class="customer-period filters"><b>Công nợ theo kỳ</b><label class="inline-field">Tháng ${monthSelect('id="cust-month"',ui.from,ui.to)}</label><label class="inline-field">Từ <input type="date" id="cust-from" value="${esc(ui.from)}"></label><label class="inline-field">Đến <input type="date" id="cust-to" value="${esc(ui.to)}"></label><button type="button" class="btn primary" id="cust-apply">Xem công nợ</button><label class="inline-field"><input type="checkbox" id="cust-active" ${ui.onlyActive?'checked':''}> Chỉ khách có nợ / phát sinh</label><button type="button" class="btn outline" id="cust-export">Xuất Excel</button></div>
  <div class="data-card customer-table-wrap"><table id="customer-table" class="data-table customer-table" data-tt="customers"><thead>${sumRow(cells)}<tr><th class="c-stt" data-tt-off>STT</th><th class="c-code">Mã KH</th><th class="c-name">Tên khách hàng</th><th${money}>Nợ đầu kỳ <small>${dmy(ui.from)}</small></th><th${money}>Tăng trong kỳ</th><th${money}>Giảm trong kỳ</th><th${money}>Nợ cuối kỳ <small>${dmy(ui.to)}</small></th>${cols.map(g=>`<th${money}>Doanh số ${esc(g.toLowerCase())} <small>trong kỳ</small></th>`).join('')}<th class="c-date">Ngày giao dịch cuối</th><th${money}>Tổng bán</th><th${money}>Tổng bán trừ trả hàng</th></tr></thead>
  <tbody id="customer-rows">${bodyHtml(c)}</tbody></table></div>
  <p class="customer-footnote">Khách dùng chung mọi kho: số liệu mọi kho và Sổ quỹ chung được cộng lại. Doanh số giấy / nẹp / khác: tiền hàng bán trong kỳ theo nhóm hàng (đã trừ giảm giá hoá đơn và hàng trả lại trong kỳ), cộng mọi kho; "khác" là các nhóm còn lại (ván, hoá chất…). Tổng bán và tổng bán trừ trả hàng tính từ trước đến nay; nợ tính theo kỳ đã chọn. Bấm tên khách để xem chi tiết từng kho và sửa nợ đầu kỳ.</p>`;
}

// Loads every warehouse once per visit, then wires the page.
export function bindCustomersTable(c){
  if(!document.querySelector('#customer-table')){if(!ui.spaces&&!ui.loading&&!ui.error)startLoad(c);return}
  if(!ui.spaces&&!ui.loading&&!ui.error)startLoad(c);
  const q=sel=>document.querySelector(sel);
  document.querySelectorAll('[data-cust-kho]').forEach(b=>b.onclick=()=>{ui.kho=b.dataset.custKho;c.render()});
  q('#customer-search').oninput=e=>{ui.q=e.target.value;q('#customer-rows').innerHTML=bodyHtml(c)};
  q('#cust-active').onchange=e=>{ui.onlyActive=e.target.checked;q('#customer-rows').innerHTML=bodyHtml(c)};
  q('#cust-month').onchange=e=>{if(!e.target.value)return;const [f,t]=monthPick(e.target.value);q('#cust-from').value=f;q('#cust-to').value=t;q('#cust-apply').click()};
  q('#cust-apply').onclick=()=>{const f=q('#cust-from').value,t=q('#cust-to').value;if(!f||!t||f>t)return c.toast('Chọn khoảng ngày hợp lệ (hoặc chọn tháng).');const mv=q('#cust-month').value;ui.month=mv&&monthRange(mv)[0]===f&&monthRange(mv)[1]===t?mv:'';ui.from=f;ui.to=t;c.render()};
  q('#cust-export').onclick=()=>{if(!window.XLSX)return c.toast('Chưa tải được bộ xuất Excel');const book=window.XLSX.utils.table_to_book(exportableTable(q('#customer-table')));window.XLSX.writeFile(book,`Cong-no-khach-hang-${ui.from}-${ui.to}.xlsx`)};
  q('#customer-table').onclick=e=>{const b=e.target.closest('[data-cons-open]');if(b)openConsolidatedDebt(c,b.dataset.consOpen)};
}

function startLoad(c){
  ui.loading=true;
  c.loadAllSpaces().then(spaces=>{ui.spaces=spaces;ui.loading=false;c.render()}).catch(error=>{ui.loading=false;ui.error=error.message;c.render()});
}
