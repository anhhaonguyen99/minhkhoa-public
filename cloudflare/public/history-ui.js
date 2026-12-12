// Screens for importing old invoices (KiotViet exports) and browsing that history.
import {modal} from './compact-ui.js';
import {esc} from './workspace-redesign.js';
import {postInvoices,undoPosted,historyCustomerKey,parseInvoiceFile,labelSummary,defaultSpace,routeInvoices,planSpace,applySpace,historyRows,rowToInvoice,invoiceStartFrom,formatInvoiceNo,summarize,PALLET_KEY,SPACE_LABEL,fold} from './kiot-import.js';
import {codeKey} from './legacy-sales.js';

const NF_VN=new Intl.NumberFormat('vi-VN'),fmt=n=>NF_VN.format(Number(n||0));
const VN={timeZone:'Asia/Ho_Chi_Minh'};
const dtf=new Intl.DateTimeFormat('vi-VN',{...VN,day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
const df=new Intl.DateTimeFormat('vi-VN',{...VN,day:'2-digit',month:'2-digit',year:'numeric'});
const keyDate=new Intl.DateTimeFormat('en-CA',{...VN,year:'numeric',month:'2-digit',day:'2-digit'});
const when=iso=>{if(!iso)return '';const p=Object.fromEntries(dtf.formatToParts(new Date(iso)).map(x=>[x.type,x.value]));return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`};
const day=iso=>iso?df.format(new Date(iso)):'';
const isoDay=iso=>iso?keyDate.format(new Date(iso)):'';
const verChip=v=>v?` <span class="chip ver-chip" title="Đã sửa ${v} lần trong phần mềm cũ">Sửa ${v} lần (.${String(v).padStart(2,'0')})</span>`:'';
// randomUUID needs a secure context; fall back to getRandomValues (RFC 4122 v4).
const uuid=()=>crypto.randomUUID?.()||'10000000-1000-4000-8000-100000000000'.replace(/[018]/g,ch=>(ch^crypto.getRandomValues(new Uint8Array(1))[0]&15>>ch/4).toString(16));
const labelName=l=>l===PALLET_KEY?'Mã PALLET':l;
const shown=(list,n)=>list.slice(0,n);

// ---------- invoice / product history views (shared by import result and later lookups) ----------
function invoiceCard(i){
  return `<article class="hist-invoice"><header><b>${esc(i.no)}</b>${verChip(i.version)}${i.split?` <span class="chip split-chip" title="Hoá đơn gốc có hàng ở nhiều kho; tổng cả hoá đơn ${fmt(i.invoiceTotal)} đ">Tách kho</span>`:''}<span>${esc(when(i.soldAt))}</span><span class="hist-customer">${esc(i.customerName)}</span><span class="hist-total">Tổng: <b>${fmt(i.total)} đ</b></span></header>${i.note?`<div class="hist-note">📝 Ghi chú hoá đơn: <b>${esc(i.note)}</b></div>`:''}<table class="data-table"><thead><tr><th>Mã · tên hàng</th><th class="money">SL</th><th class="money">Đơn giá</th><th class="money">Thành tiền</th><th>Ghi chú dòng</th></tr></thead><tbody>${i.lines.map(l=>`<tr><td><b>${esc(l.code)}</b> ${esc(l.name)}${l.note?` <span class="chip line-note hist-note-inline">${esc(l.note)}</span>`:''}</td><td class="money">${fmt(l.qty)} ${esc(l.unit||'')}</td><td class="money">${fmt(l.price)}</td><td class="money">${fmt(l.amount)}</td><td>${l.note?`<span class="chip line-note">${esc(l.note)}</span>`:''}</td></tr>`).join('')}</tbody></table></article>`;
}
function exportSheet(name,aoa,c){if(!window.XLSX)return c.toast('Chưa tải được bộ xuất Excel');const book=window.XLSX.utils.book_new();window.XLSX.utils.book_append_sheet(book,window.XLSX.utils.aoa_to_sheet(aoa),'Lich su');window.XLSX.writeFile(book,name)}
const invoiceAoa=invoices=>[['Ngày','Hoá đơn','Lần sửa','Khách hàng','Mã cũ','Ghi chú HĐ','Mã hàng','Tên hàng','SL','Đơn giá','Thành tiền','Ghi chú dòng'],...invoices.flatMap(i=>i.lines.map(l=>[when(i.soldAt),i.no,i.version||'',i.customerName,i.customerCode,i.note,l.code,l.name,l.qty,l.price,l.amount,l.note||'']))];

export function showCustomerHistory(invoices,{title,subtitle=''},c){
  invoices=invoices.slice().sort((a,b)=>new Date(b.soldAt)-new Date(a.soldAt));
  const m=modal(title);m.root.querySelector('.commerce-dialog').classList.add('hist-dialog');let limit=40,q='';
  const draw=()=>{const list=invoices.filter(i=>!q||i.lines.some(l=>fold(l.code+' '+l.name).includes(fold(q))));
    m.body.innerHTML=`${subtitle?`<p class="hist-sub">${subtitle}</p>`:''}<div class="filters"><input data-h-search placeholder="Lọc theo mã hoặc tên hàng…" value="${esc(q)}"><span>${fmt(list.length)} hoá đơn · ${fmt(list.reduce((n,i)=>n+Number(i.total),0))} đ</span><button class="btn outline" data-h-export>Xuất Excel</button></div>${shown(list,limit).map(invoiceCard).join('')||'<p>Không có hoá đơn.</p>'}${list.length>limit?`<button class="btn outline hist-more" data-h-more>Hiện thêm (${fmt(list.length-limit)} hoá đơn nữa)</button>`:''}`;
    const s=m.body.querySelector('[data-h-search]');s.onchange=()=>{q=s.value;limit=40;draw()};s.onkeydown=e=>{if(e.key==='Enter')s.onchange()};
    m.body.querySelector('[data-h-more]')?.addEventListener('click',()=>{limit+=40;draw()});
    m.body.querySelector('[data-h-export]').onclick=()=>exportSheet('Lich-su-'+fold(title).replace(/[^a-z0-9]+/g,'-')+'.xlsx',invoiceAoa(list),c);
  };draw();
}
// Tải hoá đơn phần mềm cũ theo từng trang (mặc định 20 HĐ, mới nhất trước) cho một hoặc nhiều mã hàng
// (mã đã gộp), có thể kèm khách. boundary(): mốc thời gian (ms) — mọi HĐ cũ mới hơn mốc này đã được tải,
// nên các dòng (cả HĐ trong app) từ mốc trở về sau mới hiện, tránh xen sai thứ tự. ensure(n, liveTimes):
// tải thêm trang tới khi đủ n dòng hiện được hoặc hết dữ liệu.
export function oldInvoicePager(c,{ids,customerId='',page=20}){
  const rows=[],seen=new Set(),offs=new Map(ids.map(id=>[id,0])),last=new Map(),done=new Set();let busy=null,error='';
  const allDone=()=>!c.history||done.size===ids.length;
  const boundary=()=>{if(allDone())return -Infinity;let b=-Infinity;for(const id of ids){if(done.has(id))continue;if(!last.has(id))return Infinity;b=Math.max(b,last.get(id))}return b};
  async function more(size=page){
    if(allDone())return;if(busy)return busy;
    busy=(async()=>{try{await Promise.all(ids.filter(id=>!done.has(id)).map(async id=>{
      const list=await c.history.query({customerId,productId:id,limit:size,offset:offs.get(id),count:false});
      offs.set(id,offs.get(id)+list.length);if(list.length<size)done.add(id);
      if(list.length)last.set(id,Date.parse(list.at(-1).sold_at));else last.set(id,-Infinity);
      for(const r of list)if(!seen.has(r.invoice_no)){seen.add(r.invoice_no);rows.push(r)}}));error=''}
      catch(e){error=e.message;throw e}finally{busy=null}})();
    return busy;
  }
  const visible=liveTimes=>{const b=boundary();return liveTimes.filter(t=>t>=b).length+rows.filter(r=>Date.parse(r.sold_at)>=b).length};
  return {rows,boundary,done:allDone,more,get busy(){return !!busy},get error(){return error},
    async ensure(n,liveTimes=[]){while(!allDone()&&visible(liveTimes)<n)await more()},
    async all(){while(!allDone())await more(1000)}};
}
// Lịch sử bán một mã hàng (mọi khách): HĐ trong app (live, có sẵn) + HĐ phần mềm cũ tải dần 20 HĐ / lần.
// Bấm số HĐ: HĐ trong app mở chi tiết (c.openOrder), HĐ cũ mở thẻ hoá đơn. Xuất Excel tải hết rồi mới xuất.
export function showProductHistory(live,product,c,pager){
  const ids=new Set([product.productId,...(product.ids||[])].filter(Boolean)),codes=new Set([product.code,...(product.codes||[])].map(codeKey));
  const match=l=>ids.has(l.productId)||codes.has(codeKey(l.code));
  const base=no=>String(no||'').replace(/\.\d+$/,''),T=i=>Date.parse(i.soldAt)||0,liveTimes=live.map(T),PAGE=20;
  let limit=PAGE,rows=[],all=[],errorMsg='';
  const compute=()=>{const liveNos=new Set(live.map(i=>base(i.no))),old=pager?pager.rows.map(rowToInvoice).filter(i=>!liveNos.has(base(i.no))):[];
    all=[...live,...old].flatMap(i=>i.lines.filter(match).map(l=>({i,l}))).sort((a,b)=>T(b.i)-T(a.i));
    const b=pager?pager.boundary():-Infinity;rows=all.filter(r=>T(r.i)>=b)};
  const m=modal(`Lịch sử bán · ${product.code} – ${product.name||''}`);m.root.querySelector('.commerce-dialog').classList.add('hist-dialog');
  const draw=()=>{compute();const loading=pager&&pager.busy,more=rows.length>limit||(pager&&!pager.done());
    const qty=rows.reduce((n,r)=>n+Number(r.l.qty),0),amount=rows.reduce((n,r)=>n+Number(r.l.amount),0),last=rows.find(r=>r.l.price>0),buyers=new Set(rows.map(r=>r.i.customerName)).size;
    const complete=!pager||pager.done();
    m.body.innerHTML=`<div class="overview-cards"><article><span>SL đã bán${complete?'':' *'}</span><strong>${fmt(qty)}</strong></article><article><span>Doanh số${complete?'':' *'}</span><strong>${fmt(amount)} đ</strong></article><article><span>Giá gần nhất</span><strong>${last?fmt(last.l.price):'—'}</strong></article><article><span>Số khách mua${complete?'':' *'}</span><strong>${buyers}</strong></article></div>${complete?'':'<p class="muted hist-partial">* Tính trên các lần bán đã tải (mới nhất trước). Bấm “Xem thêm” để tải tiếp, hoặc “Xuất Excel” để tải hết.</p>'}${errorMsg?`<p class="cloud-error">${esc(errorMsg)}</p>`:''}<div class="filters"><span>${complete?`Đang hiện ${fmt(Math.min(limit,rows.length))} / ${fmt(rows.length)} lần bán`:`Đang hiện ${fmt(Math.min(limit,rows.length))} lần bán mới nhất`}${loading?' · <span class="muted">đang tải hoá đơn phần mềm cũ…</span>':''}</span><button class="btn outline" data-h-export>Xuất Excel</button></div><div class="commerce-table"><table class="data-table hist-product-table"><thead><tr><th>Thời gian</th><th>Hoá đơn</th><th>Khách hàng</th><th class="money">SL</th><th class="money">Đơn giá</th><th>Ghi chú</th></tr></thead><tbody>${shown(rows,limit).map(({i,l},n)=>`<tr><td>${esc(when(i.soldAt))}</td><td><button type="button" class="link-btn" data-h-inv="${n}"><b>${esc(i.no)}</b></button>${i.version?` <span class="chip ver-chip">.${String(i.version).padStart(2,'0')}</span>`:''}${i.live?'':' <small class="muted">(HĐ cũ)</small>'}</td><td>${esc(i.customerName)}</td><td class="money">${fmt(l.qty)}</td><td class="money">${fmt(l.price)}</td><td>${l.note?`<span class="chip line-note">${esc(l.note)}</span>`:''}${i.note?` <span class="chip inv-note">${esc(i.note)}</span>`:''}</td></tr>`).join('')||`<tr><td colspan="6">${loading?'Đang tải…':'Chưa có lần bán nào.'}</td></tr>`}</tbody></table></div>${more?`<button class="btn outline hist-more" data-h-more ${loading?'disabled':''}>Xem thêm ${PAGE} dòng</button>`:''}`;
    m.body.querySelector('[data-h-more]')?.addEventListener('click',()=>{limit+=PAGE;load()});
    m.body.querySelectorAll('[data-h-inv]').forEach(b=>b.onclick=()=>{const i=rows[Number(b.dataset.hInv)]?.i;if(!i)return;if(i.live&&c.openOrder)c.openOrder(i.live);else showHistoryInvoice(i)});
    m.body.querySelector('[data-h-export]').onclick=async()=>{const btn=m.body.querySelector('[data-h-export]');
      if(pager&&!pager.done()){btn.disabled=true;btn.textContent='Đang tải hết hoá đơn…';try{await pager.all()}catch(e){errorMsg='Không tải được hoá đơn phần mềm cũ: '+e.message}if(m.root.isConnected)draw()}
      compute();exportSheet(`Lich-su-ban-${String(product.code).replace(/[^a-zA-Z0-9-]+/g,'_')}.xlsx`,[['Thời gian','Hoá đơn','Lần sửa','Khách hàng','SL','Đơn giá','Thành tiền','Ghi chú dòng','Ghi chú HĐ'],...rows.map(({i,l})=>[when(i.soldAt),i.no,i.version||'',i.customerName,l.qty,l.price,l.amount,l.note||'',i.note])],c)};
  };
  const load=()=>{draw();if(!pager)return;const p=pager.ensure(limit,liveTimes);if(m.root.isConnected)draw();p.then(()=>{errorMsg=''},e=>{errorMsg='Không tải được hoá đơn phần mềm cũ: '+e.message}).finally(()=>{if(m.root.isConnected)draw()})};
  load();
}
// Một hoá đơn của phần mềm cũ (đã đổi bằng rowToInvoice) trong cửa sổ riêng.
export function showHistoryInvoice(i){const m=modal(`Hoá đơn ${i.no} (phần mềm cũ)`);m.root.querySelector('.commerce-dialog').classList.add('hist-dialog');m.body.innerHTML=invoiceCard(i)}

// Customers / products / invoices tabs over a list of invoices (each may carry .space).
function browser(m,invoices,c,{spaces=null,extra=''}={}){
  invoices=invoices.slice().sort((a,b)=>new Date(b.soldAt)-new Date(a.soldAt));
  let tab='customers',q='',space='all',group='all',limit=100;
  const draw=()=>{
    const scoped=space==='all'?invoices:invoices.filter(i=>i.space===space),{customers,products}=summarize(scoped);
    const f=x=>!q||fold(x).includes(fold(q));
    const groups=[...new Set(products.map(p=>p.group).filter(Boolean))];
    const cust=customers.filter(x=>f(x.code+' '+x.name)),prod=products.filter(x=>f(x.code+' '+x.name)&&(group==='all'||x.group===group)),inv=scoped.filter(i=>f(i.no+' '+i.customerName+' '+i.note));
    const body=tab==='customers'?`<table class="data-table"><thead><tr><th>Mã cũ</th><th>Tên khách hàng</th><th class="money">Số HĐ</th><th class="money">Doanh số (đ)</th><th>Mua gần nhất</th><th></th></tr></thead><tbody>${shown(cust,limit).map(x=>`<tr><td><b>${esc(x.code||'—')}</b></td><td><button type="button" class="link-btn" data-h-customer="${esc(x.key)}">${esc(x.name)}</button></td><td class="money">${fmt(x.invoices)}</td><td class="money">${fmt(x.amount)}</td><td>${esc(day(x.last))}</td><td><button type="button" class="btn mini outline" data-h-customer="${esc(x.key)}">Lịch sử ›</button></td></tr>`).join('')||'<tr><td colspan="6">Không có khách hàng.</td></tr>'}</tbody></table>`
      :tab==='products'?`<table class="data-table"><thead><tr><th>Mã hàng</th><th>Tên hàng</th><th>Nhóm</th><th class="money">SL đã bán</th><th class="money">Doanh số (đ)</th><th class="money">Giá gần nhất</th><th class="money">Số HĐ</th><th></th></tr></thead><tbody>${shown(prod,limit).map(x=>`<tr><td><button type="button" class="link-btn" data-h-product="${esc(x.key)}"><b>${esc(x.code)}</b></button></td><td>${esc(x.name)}</td><td>${esc(x.group||'')}</td><td class="money">${fmt(x.qty)} ${esc(x.unit||'')}</td><td class="money">${fmt(x.amount)}</td><td class="money">${x.lastPrice?fmt(x.lastPrice):'—'}</td><td class="money">${fmt(x.invoices)}</td><td><button type="button" class="btn mini outline" data-h-product="${esc(x.key)}">Lịch sử ›</button></td></tr>`).join('')||'<tr><td colspan="8">Không có mã hàng.</td></tr>'}</tbody></table>`
      :shown(inv,Math.min(limit,60)).map(invoiceCard).join('')||'<p>Không có hoá đơn trong khoảng ngày đang xem. Hoá đơn ở ngày khác: dùng ô <b>Tìm số HĐ</b> phía trên.</p>';
    const total=tab==='customers'?cust.length:tab==='products'?prod.length:inv.length,cap=tab==='invoices'?Math.min(limit,60):limit;
    m.body.innerHTML=`${extra}<div class="hist-tabs">${[['customers','Khách hàng',customers.length],['products','Mã hàng',products.length],['invoices','Hoá đơn',new Set(scoped.map(i=>i.no)).size]].map(([k,l,n])=>`<button type="button" class="btn ${tab===k?'primary':'outline'}" data-h-tab="${k}">${l} (${fmt(n)})</button>`).join('')}</div><div class="filters"><input data-h-q placeholder="${tab==='customers'?'Tìm mã cũ, tên khách…':tab==='products'?'Tìm mã hoặc tên hàng…':'Tìm số HĐ, khách, ghi chú…'}" value="${esc(q)}">${spaces&&spaces.length>1?`<select data-h-space><option value="all">Tất cả kho</option>${spaces.map(s=>`<option value="${s}" ${space===s?'selected':''}>${SPACE_LABEL[s]||s}</option>`).join('')}</select>`:''}${tab==='products'&&groups.length>1?`<select data-h-group><option value="all">Nhóm: tất cả</option>${groups.map(g=>`<option ${group===g?'selected':''}>${esc(g)}</option>`).join('')}</select>`:''}<button class="btn outline" data-h-export>Xuất Excel</button></div><div class="commerce-table hist-browser">${body}</div>${total>cap?`<button class="btn outline hist-more" data-h-more>Hiện thêm (${fmt(total-cap)})</button>`:''}`;
    m.body.querySelectorAll('[data-h-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.hTab;q='';limit=100;draw()});
    const s=m.body.querySelector('[data-h-q]');s.onchange=()=>{q=s.value;limit=100;draw()};s.onkeydown=e=>{if(e.key==='Enter')s.onchange()};
    m.body.querySelector('[data-h-space]')?.addEventListener('change',e=>{space=e.target.value;draw()});
    m.body.querySelector('[data-h-group]')?.addEventListener('change',e=>{group=e.target.value;draw()});
    m.body.querySelector('[data-h-more]')?.addEventListener('click',()=>{limit+=tab==='invoices'?60:100;draw()});
    m.body.querySelectorAll('[data-h-customer]').forEach(b=>b.onclick=()=>{const x=customers.find(c=>c.key===b.dataset.hCustomer);showCustomerHistory(scoped.filter(i=>historyCustomerKey(i)===x.key),{title:`Lịch sử HĐ cũ · ${x.name}`,subtitle:x.code?`Mã cũ ${esc(x.code)}`:''},c)});
    m.body.querySelectorAll('[data-h-product]').forEach(b=>b.onclick=()=>{const x=products.find(p=>p.key===b.dataset.hProduct);showProductHistory(scoped,x,c)});
    m.body.querySelector('[data-h-export]').onclick=()=>tab==='customers'?exportSheet('Khach-hang-lich-su.xlsx',[['Mã cũ','Tên khách hàng','Số HĐ','Doanh số','Mua gần nhất'],...cust.map(x=>[x.code,x.name,x.invoices,x.amount,day(x.last)])],c):tab==='products'?exportSheet('Ma-hang-lich-su.xlsx',[['Mã hàng','Tên hàng','Nhóm','SL đã bán','Doanh số','Giá gần nhất','Số HĐ'],...prod.map(x=>[x.code,x.name,x.group,x.qty,x.amount,x.lastPrice,x.invoices])],c):exportSheet('Hoa-don-lich-su.xlsx',invoiceAoa(inv),c);
  };draw();
}

// ---------- browse stored history of the open warehouse (Chứng từ → Lịch sử HĐ cũ) ----------
export async function openHistoryBrowser(c){
  const m=modal('Lịch sử hoá đơn cũ · '+c.name);m.root.querySelector('.commerce-dialog').classList.add('hist-dialog');
  m.body.innerHTML='<p>Đang tải…</p>';
  let range;try{range=await c.history.range()}catch(e){m.body.innerHTML=`<p class="cloud-error">Không tải được lịch sử: ${esc(e.message)}</p>`;return}
  if(!range.last){m.body.innerHTML='<p>Kho này chưa có hoá đơn cũ nào. Admin vào Chứng từ → <b>Nhập chứng từ cũ (Excel)</b> để nhập.</p>';return}
  let to=isoDay(range.last),from=to.slice(0,8)+'01';
  const load=async()=>{
    m.body.innerHTML='<p>Đang tải…</p>';
    try{const rows=await c.history.query({from,to});const invoices=rows.map(rowToInvoice);
      const bar=`<div class="filters hist-range"><label>Từ <input type="date" data-h-from value="${from}"></label><label>đến <input type="date" data-h-to value="${to}"></label><button class="btn primary" data-h-load>Xem</button><span>Dữ liệu có từ ${esc(day(range.first))} đến ${esc(day(range.last))}</span><span class="hist-find"><input data-h-no placeholder="Tìm số HĐ (toàn bộ dữ liệu)"><button class="btn outline" data-h-find>Tìm</button></span></div>${rows.length<rows.total?`<p class="import-warn">Khoảng ngày này có <b>${fmt(rows.total)}</b> hoá đơn, đang hiện <b>${fmt(rows.length)}</b> hoá đơn mới nhất. Thu hẹp khoảng ngày để xem đủ, hoặc tìm số HĐ ở ô trên.</p>`:''}`;
      browser(m,invoices,c,{extra:bar});
      const find=async()=>{const no=String(m.body.querySelector('[data-h-no]')?.value||'').trim().toUpperCase().replace(/\.\d+$/,'');if(!no)return;try{const found=await c.history.query({invoiceNo:no,limit:300});if(!found.length)return c.toast('Không có hoá đơn '+no+' trong lịch sử.');showCustomerHistory(found.map(rowToInvoice),{title:'Tìm hoá đơn '+no,subtitle:`${fmt(found.total)} hoá đơn khớp trong toàn bộ dữ liệu${found.length<found.total?' (hiện '+fmt(found.length)+')':''}`},c)}catch(e){c.toast(e.message)}};
      const wire=()=>{const f=m.body.querySelector('[data-h-find]');if(f&&!f.onclick){f.onclick=find;m.body.querySelector('[data-h-no]').onkeydown=e=>{if(e.key==='Enter')find()}}const b=m.body.querySelector('[data-h-load]');if(!b)return;b.onclick=()=>{const f=m.body.querySelector('[data-h-from]').value,t=m.body.querySelector('[data-h-to]').value;if(!f||!t||f>t)return c.toast('Khoảng ngày không hợp lệ');from=f;to=t;load()}};
      wire();new MutationObserver(wire).observe(m.body,{childList:true});
    }catch(e){m.body.innerHTML=`<p class="cloud-error">Không tải được lịch sử: ${esc(e.message)}</p>`}
  };
  await load();
}
export async function loadCustomerHistory(customer,c){
  try{const rows=await c.history.query({customerId:customer.id,limit:20000});if(!rows.length)return c.toast('Khách này chưa có hoá đơn cũ trong lịch sử.');showCustomerHistory(rows.map(rowToInvoice),{title:`Lịch sử HĐ cũ · ${customer.name}`,subtitle:(customer.legacyCodes||[]).length?`Mã cũ ${esc(customer.legacyCodes.join(', '))}`:''},c)}
  catch(e){c.toast('Không tải được lịch sử: '+e.message)}
}
// Includes codes merged into this product (their history rows still carry the old id).
export function loadProductHistory(product,c){
  const ids=[product.id,...(product.mergedIds||[])],live=c.liveProductInvoices?c.liveProductInvoices(product):[];
  showProductHistory(live,{productId:product.id,ids,codes:product.aliases||[],code:product.code,name:product.name},c,c.history?oldInvoicePager(c,{ids}):null);
}

// ---------- import ----------
// c: {name,scope,role,spaceIds,loadAllSpaces,updateSpace,history,now,id,toast,nextCustomerCode,onSpaceData(spaceId,data)}
export async function openInvoiceImport(file,c){
  if(!window.XLSX)return c.toast('Không tải được bộ đọc Excel. Hãy thử lại khi có mạng.');
  let parsed;
  try{const book=window.XLSX.read(await file.arrayBuffer(),{type:'array',cellDates:true});parsed=parseInvoiceFile(window.XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]],{header:1,raw:true,defval:null}))}
  catch(e){return c.toast('Không đọc được file: '+e.message)}
  const m=modal('Nhập chứng từ cũ · '+file.name);m.root.querySelector('.commerce-dialog').classList.add('hist-dialog','import-dialog');
  m.body.innerHTML='<p>Đang đọc dữ liệu các kho…</p>';
  let spaceData;try{spaceData=Object.fromEntries((await c.loadAllSpaces()).map(s=>[s.id,s.data]))}catch(e){m.body.innerHTML=`<p class="cloud-error">Không tải được dữ liệu kho: ${esc(e.message)}</p>`;return}
  const targets=['giay','nep','khac'].filter(s=>spaceData[s]);
  if(targets.length<3){m.body.innerHTML='<p class="cloud-error">Cần đăng nhập bằng tài khoản admin xem được cả Kho giấy, Kho nẹp và Kho khác để nhập.</p>';return}
  const labels=labelSummary(parsed.invoices),mapping=new Map(labels.map(l=>[l.label,defaultSpace(l.label)]));
  const start=invoiceStartFrom(parsed.invoices);let startText=formatInvoiceNo(start);
  const customerChoice=new Map(),productChoice=new Map();
  let mode='history',postFrom=spaceData.giay?.postingFrom||'';
  const ck=(s,k)=>s+'|'+k;
  let parts,plans;
  const compute=()=>{parts=routeInvoices(parsed.invoices,mapping);plans=Object.fromEntries(Object.entries(parts).map(([s,inv])=>[s,planSpace(spaceData[s],inv)]))};
  const draw=()=>{
    compute();
    const newCustomers=Object.entries(plans).flatMap(([s,p])=>p.customers.filter(x=>!x.existingId||customerChoice.has(ck(s,x.key))).map(x=>({...x,space:s}))).filter((x,i,a)=>a.findIndex(y=>y.space===x.space&&y.key===x.key)===i);
    const allCustomers=Object.entries(plans).flatMap(([s,p])=>p.customers.map(x=>({...x,space:s})));
    const isNew=x=>customerChoice.has(ck(x.space,x.key))?!customerChoice.get(ck(x.space,x.key)):!x.existingId;
    const reviewCustomers=allCustomers.slice().sort((a,b)=>isNew(b)-isNew(a)||a.name.localeCompare(b.name,'vi'));
    const newProducts=Object.entries(plans).flatMap(([s,p])=>p.products.filter(x=>!x.existingId).map(x=>({...x,space:s})));
    const lines=parsed.invoices.reduce((n,i)=>n+i.lines.length,0),edited=parsed.invoices.filter(i=>i.version).length,notes=parsed.invoices.filter(i=>i.note).length,lineNotes=parsed.invoices.reduce((n,i)=>n+i.lines.filter(l=>l.note).length,0),zero=parsed.invoices.reduce((n,i)=>n+i.lines.filter(l=>!(l.price>0)).length,0);
    const dates=parsed.invoices.map(i=>i.soldAt.slice(0,10)).sort();
    const options=s=>`<option value="">＋ Tạo khách mới</option>${(spaceData[s].customers||[]).slice().sort((a,b)=>a.name.localeCompare(b.name,'vi')).map(x=>`<option value="${esc(x.id)}">${esc(x.name)} · ${esc(x.code)}</option>`).join('')}`;
    m.body.innerHTML=`<p class="cash-all-note">Hoá đơn từ <b>${day(dates[0]+'T12:00:00+07:00')}</b> đến <b>${day(dates.at(-1)+'T12:00:00+07:00')}</b>. ${mode==='post'?'Hoá đơn từ ngày ghi sổ trở đi được <b>ghi sổ như hoá đơn mới</b> (trừ tồn, ghi nợ); trước ngày đó chỉ lưu lịch sử.':'Chỉ lưu làm <b>lịch sử</b>: không thay đổi tồn kho, công nợ, sổ quỹ.'} Nhập lại cùng file sẽ bỏ qua hoá đơn đã có; bản sửa mới hơn (.02 &gt; .01) thay bản cũ trong lịch sử.</p>
<div class="overview-cards import-cards"><article><span>Hoá đơn</span><strong>${fmt(parsed.invoices.length)}</strong></article><article><span>Dòng hàng</span><strong>${fmt(lines)}</strong></article><article><span>HĐ đã sửa (.01 .02…)</span><strong>${fmt(edited)}</strong></article><article><span>Ghi chú HĐ / dòng</span><strong>${fmt(notes)} / ${fmt(lineNotes)}</strong></article><article><span>Tổng doanh số</span><strong>${fmt(parsed.invoices.reduce((n,i)=>n+i.total,0))} đ</strong></article></div>
${parsed.cancelled||parsed.badRows||parsed.zeroQty||zero?`<p class="import-warn">${[parsed.cancelled&&`${parsed.cancelled} hoá đơn đã huỷ được bỏ qua`,parsed.zeroQty&&`${parsed.zeroQty} dòng số lượng 0 (trả lại) được bỏ qua`,parsed.badRows&&`${parsed.badRows} dòng thiếu số HĐ/ngày/mã hàng được bỏ qua`,zero&&`${zero} dòng giá 0 đ: lưu lịch sử nhưng không dùng làm "giá cũ"`].filter(Boolean).join(' · ')}</p>`:''}
<h3>1 · Phân kho <small>(theo cột ${esc(parsed.classBy||'—')})</small></h3>
<div class="commerce-table"><table class="data-table"><thead><tr><th>${esc(parsed.classBy||'Nhóm')} trong file</th><th class="money">Dòng</th><th class="money">Doanh số</th><th>Nhập vào</th></tr></thead><tbody>${labels.map((l,i)=>`<tr><td><b>${esc(labelName(l.label))}</b></td><td class="money">${fmt(l.lines)}</td><td class="money">${fmt(l.amount)}</td><td><select data-map="${i}">${targets.map(s=>`<option value="${s}" ${mapping.get(l.label)===s?'selected':''}>${SPACE_LABEL[s]}</option>`).join('')}</select></td></tr>`).join('')}</tbody></table></div>
<div class="commerce-table"><table class="data-table"><thead><tr><th>Kho</th><th class="money">Hoá đơn</th><th class="money">Tách kho</th><th class="money">Khách mới</th><th class="money">Mã hàng mới</th></tr></thead><tbody>${Object.entries(plans).map(([s,p])=>`<tr><td><b>${SPACE_LABEL[s]}</b></td><td class="money">${fmt(p.invoices.length)}</td><td class="money">${fmt(p.invoices.filter(i=>i.split).length)}</td><td class="money">${fmt(p.customers.filter(x=>!x.existingId).length)}</td><td class="money">${fmt(p.products.filter(x=>!x.existingId).length)}</td></tr>`).join('')}</tbody></table></div>
<h3>2 · Số hoá đơn</h3><label class="legacy-next">Hoá đơn mới trong app bắt đầu từ<input data-start value="${esc(startText)}" placeholder="VD: HD023693"><small>Áp dụng cho các kho nhận hoá đơn trong file. Để trống nếu không muốn đổi.</small></label>
<h3>3 · Duyệt khách hàng (${fmt(reviewCustomers.filter(isNew).length)} tạo mới · ${fmt(reviewCustomers.filter(x=>!isNew(x)).length)} khớp với khách có sẵn)</h3><p class="hist-sub">Khách chưa có trong kho sẽ được <b>tạo mới</b> và giữ mã cũ để lần sau tự khớp. Chọn khách có sẵn nếu là cùng một người.</p>
<div class="commerce-table import-review"><table class="data-table"><thead><tr><th>Kho</th><th>Mã cũ</th><th>Tên trong file</th><th class="money">Số HĐ</th><th>Khách trong app</th></tr></thead><tbody>${reviewCustomers.map(x=>`<tr class="${isNew(x)?'import-new':''}"><td>${SPACE_LABEL[x.space]}</td><td>${esc(x.code||'—')}</td><td><b>${esc(x.name)}</b>${isNew(x)?' <span class="chip new-chip">Mới</span>':''}</td><td class="money">${fmt(x.invoices)}</td><td><select data-cust="${esc(ck(x.space,x.key))}">${options(x.space)}</select></td></tr>`).join('')||'<tr><td colspan="5">Tất cả khách đã có trong app.</td></tr>'}</tbody></table></div>
<h3>4 · Duyệt mã hàng mới (${fmt(newProducts.length)})</h3><p class="hist-sub">Mã được tạo với tồn đầu = 0. Bỏ tick nếu không muốn tạo: hoá đơn vẫn lưu lịch sử theo mã cũ. Mã có đuôi {DEL} (đã xoá ở phần mềm cũ) được tạo ở trạng thái <b>Ngừng kinh doanh</b>.</p>
<div class="commerce-table import-review"><table class="data-table"><thead><tr><th><input type="checkbox" data-prod-all ${newProducts.every(x=>productChoice.get(ck(x.space,x.key))!==false)?'checked':''} aria-label="Chọn tất cả"></th><th>Kho</th><th>Mã hàng</th><th>Tên hàng</th><th>Nhóm</th><th>ĐVT</th><th class="money">SL trong file</th></tr></thead><tbody>${newProducts.map(x=>`<tr><td><input type="checkbox" data-prod="${esc(ck(x.space,x.key))}" ${productChoice.get(ck(x.space,x.key))!==false?'checked':''}></td><td>${SPACE_LABEL[x.space]}</td><td><b>${esc(x.code)}</b>${x.deleted?' <span class="chip stop-badge">Ngừng KD</span>':''}</td><td>${esc(x.name)}</td><td>${esc(x.group||'')}</td><td>${esc(x.unit||'')}</td><td class="money">${fmt(x.qty)}</td></tr>`).join('')||'<tr><td colspan="7">Không có mã hàng mới.</td></tr>'}</tbody></table></div>
<h3>5 · Cách nhập</h3><div class="post-mode"><label><input type="radio" name="pm" value="history" ${mode==='history'?'checked':''}> <span><b>Chỉ lưu lịch sử</b><small>Không đổi tồn kho, công nợ, sổ quỹ. Dùng cho các tháng trước ngày chốt số dư.</small></span></label><label><input type="radio" name="pm" value="post" ${mode==='post'?'checked':''}> <span><b>Ghi sổ hoá đơn từ ngày</b> <input type="date" data-post-from value="${esc(postFrom)}"> <b>trở đi</b><small>Như lập hoá đơn mới: trừ tồn (pallet cũ nhất trước, có thể âm), ghi nợ toàn bộ – thu tiền nhập sau. Giữ số hoá đơn cũ. Hoá đơn trước ngày này chỉ lưu lịch sử.</small><em data-post-count></em></span></label></div>
<p data-error class="cloud-error" role="alert"></p><div class="modal-actions"><button type="button" class="btn secondary" data-close>Đóng</button><button type="button" class="btn primary" data-go>Duyệt &amp; nhập ${fmt(parsed.invoices.length)} hoá đơn</button></div>`;
    const countPosted=()=>{const el=m.body.querySelector('[data-post-count]');if(!el)return;const n=mode==='post'&&postFrom?parsed.invoices.filter(i=>i.soldAt.slice(0,10)>=postFrom):[];el.textContent=mode!=='post'?'':!postFrom?'Chọn ngày để xem số hoá đơn sẽ ghi sổ.':`${fmt(n.length)} hoá đơn sẽ được ghi sổ (${fmt(n.reduce((s,i)=>s+i.total,0))} đ), ${fmt(parsed.invoices.length-n.length)} hoá đơn chỉ lưu lịch sử.`};
    m.body.querySelectorAll('[name=pm]').forEach(r=>r.onchange=()=>{mode=r.value;startText=m.body.querySelector('[data-start]').value;const y=m.body.scrollTop;draw();m.body.scrollTop=y});
    const pf=m.body.querySelector('[data-post-from]');pf.oninput=pf.onchange=()=>{postFrom=pf.value;if(mode!=='post'){mode='post';m.body.querySelector('[name=pm][value=post]').checked=true}countPosted()};countPosted();
    m.body.querySelectorAll('[data-map]').forEach(sel=>sel.onchange=()=>{mapping.set(labels[Number(sel.dataset.map)].label,sel.value);startText=m.body.querySelector('[data-start]').value;draw()});
    m.body.querySelectorAll('[data-cust]').forEach(sel=>{const [s,...k]=sel.dataset.cust.split('|'),key=k.join('|'),p=plans[s].customers.find(x=>x.key===key);sel.value=customerChoice.has(sel.dataset.cust)?customerChoice.get(sel.dataset.cust):(p?.existingId||'');sel.onchange=()=>{customerChoice.set(sel.dataset.cust,sel.value);startText=m.body.querySelector('[data-start]').value;const y=m.body.scrollTop;draw();m.body.scrollTop=y}});
    m.body.querySelectorAll('[data-prod]').forEach(b=>b.onchange=()=>productChoice.set(b.dataset.prod,b.checked));
    m.body.querySelector('[data-prod-all]')?.addEventListener('change',e=>{for(const x of newProducts)productChoice.set(ck(x.space,x.key),e.target.checked);startText=m.body.querySelector('[data-start]').value;draw()});
    m.body.querySelector('[data-start]').oninput=e=>{startText=e.target.value};
    m.body.querySelector('[data-close]').onclick=m.close;
    m.body.querySelector('[data-go]').onclick=()=>run(reviewCustomers.filter(isNew).length,newProducts.filter(x=>productChoice.get(ck(x.space,x.key))!==false).length);
  };
  const run=async(createCustomers,createProducts)=>{
    const err=m.body.querySelector('[data-error]'),go=m.body.querySelector('[data-go]');
    const txt=String(startText||'').trim(),sm=/^([A-Za-z]*)(\d+)$/.exec(txt);
    if(txt&&!sm){err.textContent='Số hoá đơn tiếp theo phải dạng chữ + số, ví dụ HD023693.';return}
    const invoiceStart=sm?{prefix:sm[1].toUpperCase(),width:sm[1]?sm[2].length:0,next:Number(sm[2])}:null;
    if(mode==='post'&&!/^\d{4}-\d{2}-\d{2}$/.test(postFrom||'')){err.textContent='Chọn ngày bắt đầu ghi sổ.';return}
    const posting=mode==='post'?parsed.invoices.filter(i=>i.soldAt.slice(0,10)>=postFrom).length:0;
    if(!confirm(`Nhập ${fmt(parsed.invoices.length)} hoá đơn vào ${Object.keys(plans).map(s=>SPACE_LABEL[s]).join(', ')}? Sẽ tạo ${createCustomers} khách mới và ${createProducts} mã hàng mới.${posting?` Ghi sổ ${fmt(posting)} hoá đơn từ ${postFrom.split('-').reverse().join('/')}: trừ tồn kho và ghi nợ cho khách.`:''}`))return;
    go.disabled=true;m.root.querySelector('[data-close]').disabled=true;
    const done=[],report=[];let batchId;
    try{
      batchId=uuid();
      for(const [s,inv] of Object.entries(parts)){
        go.textContent=`Đang lưu ${SPACE_LABEL[s]}…`;
        const decisions={customers:new Map(),products:new Map()};
        for(const [k,v] of customerChoice)if(k.startsWith(s+'|'))decisions.customers.set(k.slice(s.length+1),v);
        for(const [k,v] of productChoice)if(k.startsWith(s+'|'))decisions.products.set(k.slice(s.length+1),v);
        const {result:ids,data}=await c.updateSpace(s,next=>{const plan=planSpace(next,inv),r=applySpace(next,plan,decisions,{makeId:c.id,nextCustomerCode:c.nextCustomerCode,space:s,invoiceStart});if(mode==='post'){r.post=postInvoices(next,plan.invoices,r,{from:postFrom,batchId,makeId:c.id,source:file.name});next.postingFrom=postFrom}return r});
        c.onSpaceData(s,data);spaceData[s]=data;
        const rows=historyRows(planSpace(data,inv),ids);
        const r=await c.history.import(s,rows,batchId,file.name,(n,t)=>{go.textContent=`${SPACE_LABEL[s]}: ${fmt(n)}/${fmt(t)} hoá đơn…`});
        done.push(s);report.push({space:s,...r,customers:ids.createdCustomers,products:ids.createdProducts,post:ids.post});
        for(const i of inv){i.space=s;i.customerId=ids.customerIds.get(i.customerCode||'name:'+fold(i.customerName))||'';for(const l of i.lines)l.productId=ids.productIds.get(codeKey(l.code))||''}
      }
    }catch(e){err.textContent=`Lỗi khi nhập${done.length?` (đã xong: ${done.map(s=>SPACE_LABEL[s]).join(', ')})`:''}: ${e.message}. Có thể nhập lại file: phần đã có sẽ được bỏ qua.`;go.disabled=false;go.textContent='Thử lại';m.root.querySelector('[data-close]').disabled=false;return}
    c.toast('Đã nhập chứng từ cũ');
    showResult(report,batchId);
  };
  const showResult=(report,batchId)=>{
    m.root.querySelector('header h2').textContent=`Đã nhập ${fmt(parsed.invoices.length)} hoá đơn · ${file.name}`;
    const all=Object.values(parts).flat();
    const extra=`<div class="import-report">${report.map(r=>`<span><b>${SPACE_LABEL[r.space]}</b>: ${fmt(r.inserted)} mới · ${fmt(r.updated)} cập nhật bản sửa · ${fmt(r.skipped)} đã có · ${fmt(r.customers)} khách mới · ${fmt(r.products)} mã mới${r.post?` · <b>ghi sổ ${fmt(r.post.posted)} hoá đơn (${fmt(r.post.amount)} đ)</b>${r.post.existed?`, ${fmt(r.post.existed)} đã có`:''}${r.post.missingProduct?`, ${fmt(r.post.missingProduct)} không ghi sổ được do thiếu mã hàng`:''}`:''}</span>`).join('')}<button type="button" class="btn mini outline danger" data-undo>Xoá lần nhập này</button></div>`;
    browser(m,all,c,{spaces:Object.keys(parts),extra});
    const wire=()=>{const u=m.body.querySelector('[data-undo]');if(!u||u.dataset.wired)return;u.dataset.wired='1';u.onclick=async()=>{const posted=report.some(r=>r.post?.posted);if(!confirm(`Xoá lần nhập này? Xoá hoá đơn lịch sử${posted?' và gỡ các hoá đơn đã ghi sổ (hoàn lại tồn kho, công nợ) – trừ hoá đơn đã sửa hoặc có trả hàng':''}. Khách hàng và mã hàng đã tạo vẫn giữ lại.`))return;u.disabled=true;try{let n=0,removed=0;const kept=[];for(const r of report){if(r.post?.posted){const {result,data}=await c.updateSpace(r.space,d=>undoPosted(d,batchId));c.onSpaceData(r.space,data);removed+=result.removed;kept.push(...result.kept)}n+=await c.history.deleteBatch(r.space,batchId)}c.toast(`Đã xoá ${fmt(n)} hoá đơn lịch sử${removed?`, gỡ ${fmt(removed)} hoá đơn ghi sổ`:''}${kept.length?`; giữ ${kept.length} hoá đơn đã sửa: ${kept.slice(0,5).join(', ')}`:''}`);m.close()}catch(e){u.disabled=false;c.toast('Không xoá được: '+e.message)}}};
    wire();new MutationObserver(wire).observe(m.body,{childList:true});
  };
  draw();
}
