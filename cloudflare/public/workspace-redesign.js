import {modal} from './compact-ui.js';
import {creatorTag} from './doc-creator.js';
import {CASH_REASONS} from './cashbook.js';
import {exportableTable,sumRow} from './table-tools.js';
import {availablePallets,palletLedger,countedBalance,chronological} from './warehouse.js';
import {saleAmounts} from './sales-payment.js';
import {ADJUSTMENT} from './approval.js';
import {parseMoney,moneyValue} from './money-field.js';
import {blockReason} from './doc-cancel.js';
import {isPurchase,purchaseTotals,lineAmount} from './purchase-doc.js';
import {COMMON,khoOf} from './kho-tag.js';
// Phiếu thu / chi, điều chỉnh công nợ nằm ở sổ chung: trang Chứng từ đọc thêm sổ chung (lưu tạm 60 giây,
// đọc lại sau khi có phiếu công nợ mới) và hiện các phiếu ghi cho kho đang mở.
const commonBook={data:null,at:0,loading:false};
globalThis.addEventListener?.('mk-debt-changed',()=>{commonBook.at=0});
function commonData(c){
  if(!c.readSpace||c.scope===COMMON||!(c.spaceIds||[]).includes(COMMON))return null;
  if((!commonBook.data||Date.now()-commonBook.at>60000)&&!commonBook.loading){commonBook.loading=true;
    c.readSpace(COMMON).then(r=>{commonBook.data=r.data||{};commonBook.at=Date.now();commonBook.loading=false;c.render?.()}).catch(()=>{commonBook.loading=false;commonBook.at=Date.now()})}
  return commonBook.data;
}
// Bộ lọc loại chứng từ ở trang Chứng từ: đủ các loại (kiểm kê KK, xuất huỷ, thu, chi, kết chuyển…).
// Dòng kiểm kê: tồn sổ ngay trước giờ kiểm kê (tính lại theo dữ liệu hiện tại) → số đếm thực tế.
function countText(s,d,l){if(l.countedQty===undefined||d.reason!==ADJUSTMENT)return '';const p=s.products.find(x=>x.id===l.productId);if(!p||!l.palletCode)return '';const b=countedBalance(s,p,d,l.palletCode),diff=Math.round((Number(l.countedQty)-b)*1000)/1000;return ` · Tồn sổ ${fmt(b)} → thực tế ${fmt(l.countedQty)} (${diff>0?'+':''}${fmt(diff)})`}
// Cột Khách hàng / NCC của phiếu kiểm kê: số chênh lệch (tăng / giảm) theo đơn vị, tính lại theo dữ liệu hiện tại.
function countDiff(s,d){
  const up=new Map(),down=new Map(),byId=new Map(s.products.map(p=>[p.id,p]));
  for(const l of d.lines||[]){const p=byId.get(l.productId);if(!p)continue;const u=p.unit||'';
    const v=l.countedQty!==undefined&&l.palletCode?Math.round((Number(l.countedQty)-countedBalance(s,p,d,l.palletCode))*1000)/1000:(d.type==='receipt'?1:-1)*Number(l.qty||0);
    if(v>0)up.set(u,(up.get(u)||0)+v);else if(v<0)down.set(u,(down.get(u)||0)-v)}
  const part=(m,sign)=>[...m].map(([u,v])=>`${sign}${fmt(v)} ${u}`).join(', ');
  const t=[part(up,'+'),part(down,'−')].filter(Boolean).join(' / ');return t?'Chênh '+t:'Không chênh lệch';
}
const DOC_TYPES=[['all','Tất cả'],['sale','Bán hàng'],['return','Trả hàng'],['receipt','Nhập hàng'],['issue','Xuất khác'],['destroy','Xuất huỷ'],['kk','Kiểm kê'],['cash_in','Phiếu thu'],['cash_out','Phiếu chi'],['debt','Điều chỉnh công nợ'],['discount','Chiết khấu thanh toán'],['transfer','Kết chuyển công nợ']];
function docTypeIs(d,t){
  if(t==='all')return true;
  const ret=!!(d.returnOrderId||d.returnSource),adj=d.reason===ADJUSTMENT;
  switch(t){
    case 'return':return ret;
    case 'receipt':return d.type==='receipt'&&!ret&&!adj;
    case 'issue':return d.type==='issue'&&!adj;
    case 'destroy':return d.type==='issue'&&d.reason==='Xuất huỷ';
    case 'kk':return adj;
    case 'cash_in':return d.type==='cash'&&d.kind==='receipt';
    case 'cash_out':return d.type==='cash'&&d.kind!=='receipt';
    case 'debt':return d.type==='debt'&&d.kind!=='discount'&&d.kind!=='transfer';
    case 'discount':return d.type==='debt'&&d.kind==='discount';
    case 'transfer':return d.type==='debt'&&d.kind==='transfer';
    default:return d.type===t;
  }
}

export const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const NF_VN=new Intl.NumberFormat('vi-VN'),fmt=n=>NF_VN.format(Number(n||0));
const dmy=s=>/^\d{4}-\d{2}-\d{2}$/.test(String(s))?String(s).slice(8,10)+'/'+String(s).slice(5,7)+'/'+String(s).slice(0,4):esc(s);
const sum=(xs,key)=>xs.reduce((n,x)=>n+Number(x[key]||0),0);
// Dòng hàng = các dòng cùng mã; dòng sao chép (line.row) thành dòng riêng (hoá đơn in thành dòng riêng).
export const lineKey=l=>l.row?l.productId+'~'+l.row:l.productId;
export function groupLines(lines){const groups=new Map();for(const line of lines){const key=lineKey(line);const g=groups.get(key)||{productId:line.productId,key,lines:[],qty:0,amount:0};g.lines.push(line);g.qty+=Number(line.qty);g.amount+=Number(line.qty)*Number(line.unitPrice||0);groups.set(key,g)}return [...groups.values()]}
// Dự kiến hết hàng (quy tắc 08/12/2026): tốc độ bán = (SL bán − SL khách trả) trong RUNOUT_DAYS ngày gần nhất
// (tính cả hôm nay) ÷ RUNOUT_DAYS; số ngày còn = tồn ÷ tốc độ. Nhập hàng, kiểm kê, xuất huỷ, xuất khác không tính.
export const RUNOUT_DAYS=90,SOON_DAYS=7;
const PHONE=window.matchMedia('(max-width: 760px)');
// Điện thoại: bấm mã hàng mở bảng thao tác (Thẻ kho · Lịch sử · Sửa · xem pallet), các nút này bấm hộ nút gốc trên dòng.
function productSheet(b,c){
 const tr=b.closest('tr'),pick=sel=>tr.querySelector(sel),items=[[pick('[data-go-stock]'),'Thẻ kho'],[pick('[data-product-history]'),'Lịch sử bán'],[pick('[data-edit-product]'),'Sửa mã hàng']].filter(x=>x[0]);
 const name=tr.querySelector('.m-name')?.textContent||'',code=(b.textContent||'').replace(/^[▸▾]\s*/,'');
 const m=modal(`${code}${name?' · '+name:''}`);m.root.querySelector('.commerce-dialog')?.classList.add('mc-sheet');
 const box=document.createElement('div');box.className='mc-menu';
 const add=(label,fn)=>{const x=document.createElement('button');x.type='button';x.className='mc-menu-item';x.textContent=label;x.onclick=()=>{m.close();fn()};box.append(x)};
 for(const [el,label] of items)add(label,()=>el.click());
 add(b.textContent.trim().startsWith('▾')?'Ẩn danh sách pallet':'Xem tồn từng pallet',()=>{const ev=new MouseEvent('click',{bubbles:true});ev.__mcSheet=true;b.dispatchEvent(ev)});
 m.body.append(box);
}
export function runOut(moves,stock,since,today){
 let sold=0;for(const m of moves){if(m.date<since||m.date>today)continue;if(m.type==='sale')sold+=m.qty;else if(m.type==='receipt'&&/trả/i.test(m.reason||''))sold-=m.qty}
 const dmyS=d=>d.split('-').reverse().join('/');
 if(stock<=1e-9)return {level:'red',html:'<b>Hết hàng</b>',title:''};
 if(sold<=1e-9)return {level:'slow',html:'Chậm bán',title:`Không bán trong ${RUNOUT_DAYS} ngày gần nhất`};
 const rate=sold/RUNOUT_DAYS,days=Math.floor(stock/rate),end=new Date(Date.parse(today)+days*864e5).toISOString().slice(0,10);
 const level=days<=15?'red':days<=30?'amber':'';
 return {level,html:days>730?'Trên 2 năm':`${days} ngày <small>~${dmyS(end)}</small>`,title:`Bán TB ${Math.round(rate*100)/100}/ngày (${Math.round(sold*100)/100} trong ${RUNOUT_DAYS} ngày)`,days};
}
export function rangeRows(state,p,from,to){const moves=palletLedger(state,p,to).moves,codes=[...new Set(moves.map(m=>m.palletCode))];return codes.map(code=>{const xs=moves.filter(m=>m.palletCode===code),opening=xs.filter(m=>m.date<from).reduce((n,m)=>n+(m.type==='receipt'?m.qty:-m.qty),0),current=xs.filter(m=>m.date>=from),incoming=sum(current.filter(m=>m.type==='receipt'),'qty'),outgoing=sum(current.filter(m=>m.type!=='receipt'),'qty');return {code,opening,incoming,outgoing,closing:opening+incoming-outgoing}})}
const cards=(labels,values,unit='')=>`<div class="overview-cards">${labels.map((label,i)=>`<article><span>${label}</span><strong>${fmt(values[i])} ${esc(unit)}</strong></article>`).join('')}</div>`;
const ui={from:new Date().toLocaleDateString('en-CA').slice(0,8)+'01',to:new Date().toLocaleDateString('en-CA'),search:'',productStatus:'active',productGroup:'',productKind:'',product:'',pallet:'',type:'all',customer:'',docProduct:'',status:'all',selected:{},expanded:new Set(),showZero:new Set(),docSort:{col:0,dir:-1},docPage:1};
const REASONS={...CASH_REASONS},reasonText=r=>REASONS[r]||r||'';
const status=d=>d.status==='cancelled'?'Đã huỷ':d.status==='pending'?'Chờ admin duyệt':d.status==='approved'?'Đã duyệt':'Đã ghi sổ';
const badge=d=>`<span class="chip ${d.status==='pending'?'pending-badge':d.status==='cancelled'?'cancelled-badge':''}">${status(d)}</span>`;
const btn=(label,attr)=>`<button type="button" class="btn mini outline" ${attr}>${label}</button>`;
// Huỷ (kế toán, admin; phiếu còn, giữ số) / Xoá hẳn (admin) hoá đơn, phiếu kho, phiếu trả (doc-cancel.js).
const docButtons=(s,d,c)=>{if(c.readonly||blockReason(s,d.id,'delete'))return '';return `${c.cancelDoc&&d.status!=='cancelled'?`<button type="button" class="btn mini outline danger-btn" data-red-doc-cancel="${esc(d.id)}">Huỷ phiếu</button>`:''}${c.deleteDoc?`<button type="button" class="btn mini outline danger-btn" data-red-doc-delete="${esc(d.id)}">Xoá phiếu</button>`:''}`};
// Huỷ (kế toán, admin) / Xoá (admin) phiếu thu chi không gắn hoá đơn, ngoài kỳ đã chốt (cash-cancel.js).
const cashButtons=(s,d,c)=>c.readonly||d.saleOrderId||(s.periodClose?.through&&d.date<=s.periodClose.through)?'':`${c.cancelCash&&d.status!=='cancelled'?`<button type="button" class="btn mini outline danger-btn" data-red-cash-cancel="${esc(d.id)}">Huỷ phiếu</button>`:''}${c.deleteCash?`<button type="button" class="btn mini outline danger-btn" data-red-cash-delete="${esc(d.id)}">Xoá phiếu</button>`:''}`;
// dd/mm/yyyy hh:mm (Vietnam time) when the document has a time, else the date only.
// Vietnam is UTC+7 all year (no daylight saving): plain arithmetic, no Intl formatter per call
// (the debt pages call this once per ledger entry, ~46k times with a year of invoices).
const pad2=n=>(n<10?'0':'')+n;
export function docTime(d){const t=d.soldAt||d.createdAt,ms=t?Date.parse(t):NaN;if(!Number.isNaN(ms)){const v=new Date(ms+7*3600e3),y=v.getUTCFullYear(),m=pad2(v.getUTCMonth()+1),day=pad2(v.getUTCDate());if(!d.date||`${y}-${m}-${day}`===d.date)return `${day}/${m}/${y} ${pad2(v.getUTCHours())}:${pad2(v.getUTCMinutes())}`}return dmy(d.date)}
// Phiếu nhập mua: đủ cột như mẫu phiếu nhập cũ.
function purchaseDetails(s,d,c){
 const t=purchaseTotals(d),products=new Map(s.products.map(p=>[p.id,p])),closed=s.periodClose?.through&&d.date<=s.periodClose.through;
 return `<div class="doc-head"><h2>${esc(d.docNo)}</h2><span class="doc-time" title="Thời gian">${esc(docTime(d))}</span>${creatorTag(d)?`<span class="doc-creator">Người lập: ${creatorTag(d)}</span>`:''}</div>${badge(d)}
 <dl class="pn-info"><div><dt>Mã NCC</dt><dd>${esc(d.supplierCode||'—')}</dd></div><div><dt>Nhà cung cấp</dt><dd>${esc(d.supplier||'—')}</dd></div>${d.note?`<div><dt>Ghi chú</dt><dd>${esc(d.note)}</dd></div>`:''}${d.legacySource?`<div><dt>Nguồn</dt><dd>Nhập từ ${esc(d.legacySource)}</dd></div>`:''}</dl>
 <div class="pn-lines"><table class="data-table"><thead><tr><th>Mã hàng</th><th>Tên hàng</th><th>ĐVT</th><th>Ghi chú HH</th><th class="money">SL</th><th class="money">Giá nhập</th><th class="money">Giảm giá</th><th class="money">Thành tiền</th></tr></thead><tbody>
 ${(d.lines||[]).map(l=>{const p=products.get(l.productId);return `<tr><td><b>${esc(p?.code||'')}</b><small>${esc(l.noPallet?'Không gán pallet':l.palletCode||'')}</small></td><td>${esc(l.label||p?.printName||p?.name||'')}</td><td>${esc(p?.unit||'')}</td><td>${esc(l.note||'')}</td><td class="money">${fmt(l.qty)}</td><td class="money">${fmt(l.unitCost)}</td><td class="money">${fmt(l.discount)}</td><td class="money">${fmt(lineAmount(l))}</td></tr>`}).join('')}</tbody></table></div>
 <div class="document-totals">${[['Tổng số mặt hàng',t.items,''],['Tổng số lượng',t.qty,''],['Tổng tiền hàng',t.goods,' ₫'],['Giảm giá',t.discount,' ₫'],['Cần trả NCC',t.total,' ₫']].map(([k,v,u])=>`<div>${k}<strong>${fmt(v)}${u}</strong></div>`).join('')}</div>
 <div class="page-actions">${btn('Xem đủ cột',`data-red-full="${esc(d.id)}"`)}${!c.readonly&&!closed&&d.status!=='cancelled'?btn('Sửa phiếu nhập',`data-red-edit="${esc(d.id)}"`):''}${docButtons(s,d,c)}</div>`;
}
function docDetails(s,d,c){if(!d)return '<div class="empty-state">Chọn chứng từ để xem chi tiết</div>';if(isPurchase(d))return purchaseDetails(s,d,c);const sale=!!d.orderNo,cash=!!d.kind,a=sale?saleAmounts(d):null;
const who=s.customers.find(x=>x.id===d.customerId),stamp=docTime(d);
return `<div class="doc-head"><h2>${esc(d.orderNo||d.docNo||d.no)}</h2><span class="doc-time" title="Thời gian lập">${esc(stamp)}</span>${creatorTag(d)?`<span class="doc-creator">Người lập: ${creatorTag(d)}</span>`:''}${who?`<button type="button" class="link-btn doc-customer" data-red-customer="${esc(who.id)}" title="Xem công nợ khách hàng">${esc(who.name)}</button>`:(d.supplier||d.party)?`<span class="doc-party">${esc(d.supplier||d.party)}</span>`:''}</div>${badge(d)}${(d.category||reasonText(d.reason))?`<p>${esc((d.category||reasonText(d.reason)))}</p>`:''}${d.refInvoice?`<p>Hoá đơn gốc: <b>${esc(d.refInvoice)}</b></p>`:''}${cash?`<h2>${fmt(d.amount)} ₫</h2><p>${esc(s.cashAccounts.find(x=>x.id===d.accountId)?.name)}</p>`:groupLines(d.lines||[]).map(g=>{const p=s.products.find(p=>p.id===g.productId);const lbl=g.lines.find(l=>l.label)?.label,nt=g.lines.find(l=>l.note)?.note;return `<section class="detail-product"><b>${esc(p?.code)} · ${esc(lbl||p?.printName||p?.name)}</b>${nt?` <span class="chip line-note">${esc(nt)}</span>`:''}<p>${fmt(g.qty)} ${esc(p?.unit)} ${sale?' · '+fmt(g.amount)+' ₫':''}</p>${g.lines.map(l=>`<small>${esc(l.noPallet?'Không gán pallet':l.palletCode||'—')} · ${fmt(l.qty)}${sale?' × '+fmt(l.unitPrice)+' ₫':''}${countText(s,d,l)}</small>`).join('')}</section>`}).join('')}${sale?`<div class="document-totals">${[['Tổng tiền hàng',a.subtotal],['Giảm giá',a.discount],['Khách cần trả',a.total],['Đã thanh toán',a.paid],['Còn nợ',a.remaining]].map(([k,v])=>`<div>${k}<strong>${fmt(v)} ₫</strong></div>`).join('')}</div>`:''}${d.note?`<p>Ghi chú: ${esc(d.note)}</p>`:''}${d.returnOrderId?`<p>Trả theo ${esc(d.returnOrderNo)} · Giảm công nợ <b>${fmt(d.creditAmount)} ₫</b></p>`:d.returnSource?`<p>Giảm công nợ <b>${fmt(d.creditAmount)} ₫</b>${d.refunded?` · Đã trả lại khách ${fmt(d.refunded)} ₫`:''}</p>`:''}${d.approvedAt?`<p>Admin duyệt: ${esc(new Date(d.approvedAt).toLocaleString('vi-VN'))}</p>`:''}<div class="page-actions">${!c.readonly&&d.status!=='cancelled'&&(d.returnOrderId||d.returnSource)?btn('Sửa phiếu trả',`data-red-return-edit="${esc(d.id)}"`):''}${!c.readonly&&d.status!=='cancelled'&&!d.periodCarry&&!cash&&!d.returnOrderId&&!d.returnSource&&!(d.reason===ADJUSTMENT&&d.status==='approved')?btn('Sửa chứng từ',`data-red-edit="${esc(d.id)}"`):''}${d.status==='pending'&&c.role==='admin'?`<button class="btn primary" data-approve="${esc(d.id)}">Duyệt cân đối tồn kho</button>`:''}${sale?btn('In A5 / Gửi ảnh Zalo',`data-red-print="${esc(d.id)}"`):''}${!cash?docButtons(s,d,c):''}${cash&&(s.cashVouchers||[]).some(x=>x.id===d.id)?cashButtons(s,d,c):''}${btn('Mở chi tiết đầy đủ',`data-red-detail="${esc(d.id)}"`)}</div>`}
export function operationsPage(s,view,c){
 if(view==='inventory')view='products';
 const title={products:'Hàng hoá',stockcard:'Thẻ kho',documents:'Chứng từ'}[view];if(!title)return null;
 const dateFilter=`<select data-red-preset><option value="">Khoảng ngày</option><option value="day">Hôm nay</option><option value="month">Tháng này</option><option value="quarter">Quý này</option></select><input type="date" data-red-field="from" value="${ui.from}"><span>đến</span><input type="date" data-red-field="to" value="${ui.to}">`;
 let html=`<section class="page modern-page"><div class="page-head"><div><h1>${title}</h1><p>${esc(c.name)}${s.periodClose?.through?` · <span class="closed-note" title="Chứng từ đến ngày này xem ở Sổ đã chốt">Đã chốt sổ đến ${s.periodClose.through.split('-').reverse().join('/')}</span>`:''} · ${view==='products'?`${s.products.length} mã hàng · bấm ▸ để xem từng pallet`:'Chứng từ cân đối chờ duyệt chưa tính vào tồn kho'}</p></div><div class="page-actions">${view==='products'&&!c.readonly?btn('Xuất huỷ','data-stock-action="destroy"')+btn('Kiểm kê','data-stock-action="adjust"'):''}${view!=='documents'?btn('Xuất Excel','data-red-export'):''}${view==='products'&&!c.readonly&&['admin','ketoan','accountant'].includes(c.role)?btn('Gộp mã hàng','data-merge-products'):''}${view==='products'&&!c.readonly?'<input id="xlsx-input" type="file" accept=".xlsx,.xls,.csv" hidden>'+btn('Nhập từ Excel','id="import-xlsx"')+'<button type="button" class="btn primary" id="add-product">＋ Thêm mã hàng</button>':''}</div></div><div class="filters${view==='documents'?' doc-filters':''}">${view==='products'?'':dateFilter}`;
 if(view==='documents'){
 html+=`<select data-red-field="type">${DOC_TYPES.map(([v,l])=>`<option value="${v}" ${ui.type===v?'selected':''}>${l}</option>`).join('')}</select><select data-red-field="status"><option value="all">Tất cả trạng thái</option><option value="pending" ${ui.status==='pending'?'selected':''}>Chờ admin duyệt</option><option value="cancelled" ${ui.status==='cancelled'?'selected':''}>Đã huỷ</option></select><input data-red-field="search" class="doc-search" value="${esc(ui.search)}" placeholder="Tìm số chứng từ hoặc tên khách"><button class="btn primary" data-red-apply>Lọc</button>
 <div class="doc-filter-split"><select data-red-field="customer"><option value="">Tất cả khách hàng</option>${s.customers.map(x=>`<option value="${esc(x.id)}" ${x.id===ui.customer?'selected':''}>${esc(x.name)}</option>`).join('')}</select><select data-red-field="docProduct"><option value="">Tất cả mã hàng</option>${s.products.map(p=>`<option value="${esc(p.id)}" ${p.id===ui.docProduct?'selected':''}>${esc(p.code)} (${esc(p.name)})</option>`).join('')}</select></div>`;
 }else if(view==='stockcard'){
 ui.product=s.products.some(p=>p.id===ui.product)?ui.product:s.products[0]?.id||'';
 const p=s.products.find(p=>p.id===ui.product),codes=p?[...palletLedger(s,p,ui.to).balances.keys()]:[];
 html+=`<select data-red-field="product" id="red-product"><option value="">Chọn mã hàng</option>${s.products.map(p=>`<option value="${esc(p.id)}" ${p.id===ui.product?'selected':''}>${esc(p.code)} (${esc(p.name)})</option>`).join('')}</select><select data-red-field="pallet"><option value="">Tất cả pallet</option>${codes.map(code=>`<option ${ui.pallet===code?'selected':''}>${esc(code)}</option>`).join('')}</select>`;
 }
 if(view==='products'){const groups=[...new Set(s.products.map(p=>p.group||'').filter(Boolean))].sort((a,b)=>a.localeCompare(b,'vi'));html+=`<select data-red-field="productGroup" aria-label="Nhóm hàng"><option value="">Tất cả nhóm hàng</option>${groups.map(g=>`<option ${g===ui.productGroup?'selected':''}>${esc(g)}</option>`).join('')}</select>`}
 // Loại hàng: Hàng hoá (mặc định) / Dịch vụ (kind:'service', không tính tồn kho).
 if(view==='products')html+=`<select data-red-field="productKind" aria-label="Loại hàng">${[['','Tất cả loại hàng'],['goods','Hàng hoá'],['service','Dịch vụ']].map(([v,l])=>`<option value="${v}" ${ui.productKind===v?'selected':''}>${l}</option>`).join('')}</select>`;
 if(view==='products')html+=`<select data-red-field="productStatus" aria-label="Trạng thái kinh doanh">${[['active','Đang kinh doanh'],['stopped','Ngừng kinh doanh'],['all','Tất cả mã hàng']].map(([v,l])=>`<option value="${v}" ${ui.productStatus===v?'selected':''}>${l}</option>`).join('')}</select>`;
 if(view==='products')html+=`<input data-red-field="search" value="${esc(ui.search)}" placeholder="Tìm mã hoặc tên hàng">`;
 html+=view==='documents'?'</div>':'<button class="btn primary" data-red-apply>Lọc</button></div>';
 if(view==='products'){
 const today=(c.now?c.now():new Date().toLocaleDateString('en-CA')),since=new Date(Date.parse(today)-(RUNOUT_DAYS-1)*864e5).toISOString().slice(0,10);
 const rows=s.products.filter(p=>(!ui.productKind||(ui.productKind==='service')===(p.kind==='service'))&&(!ui.productGroup||(p.group||'')===ui.productGroup)&&(ui.productStatus==='all'||(ui.productStatus==='stopped')===!!p.discontinued)&&(p.code+' '+p.name).toLocaleLowerCase('vi').includes(ui.search.toLocaleLowerCase('vi'))).map(p=>{if(p.trackStock===false)return {p,lots:null};const L=palletLedger(s,p,today),lots=[...L.balances].map(([code,closing])=>({code,closing:Math.round(closing*1000)/1000}));return {p,lots,run:runOut(L.moves,sum(lots,'closing'),since,today)}});
 const soon=rows.filter(x=>x.run&&x.run.days!=null&&x.run.days<=SOON_DAYS&&sum(x.lots,'closing')>0);
 html+=soon.length||ui.soon?`<button type="button" class="runout-soon ${ui.soon?'on':''}" data-runout-soon>${ui.soon?`Đang lọc: hàng sắp hết trong ${SOON_DAYS} ngày (${soon.length}) · bấm để xem tất cả`:`⏳ Số hàng sắp hết trong ${SOON_DAYS} ngày: <b>${soon.length}</b> mặt hàng — bấm để lọc`}</button>`:'';
 const shownRows=ui.soon?soon:rows;
 html+=`<div class="data-card"><table class="data-table product-stock-table" id="red-export-table" data-tt="products"><thead>${sumRow([null,null,null,"qty",null,null])}<tr><th>Mã hàng / Pallet</th><th>Tên hàng</th><th>ĐVT</th><th data-sum="qty" data-sum-unit="2">Tồn kho</th><th title="Tồn kho chia cho lượng bán trung bình mỗi ngày trong ${RUNOUT_DAYS} ngày gần nhất">Dự kiến hết hàng</th><th></th></tr></thead><tbody>${shownRows.map(({p,lots,run})=>`<tr class="product-total-row ${p.discontinued?'discontinued-row':''}"><td>${lots?btn((ui.expanded.has(p.id)?'▾ ':'▸ ')+esc(p.code),`data-expand="${esc(p.id)}"`):`<b class="untracked-code">${esc(p.code)}</b>`}<small class="m-only m-name">${esc(p.name)}</small></td><td>${esc(p.name)}${p.kind==='service'?' <span class="chip service-badge">Dịch vụ</span>':''}${p.discontinued?' <span class="chip stop-badge">Ngừng KD</span>':''}</td><td>${esc(p.unit)}</td><td class="money">${lots?fmt(sum(lots,'closing')):'—'}</td><td class="runout ${run?run.level:''}"${run?.title?` title="${esc(run.title)}"`:''}>${run?run.html:'—'}</td><td class="row-actions">${lots?btn('Thẻ kho',`data-go-stock="${esc(p.id)}"`):`<small>${p.kind==='service'?'Dịch vụ – không tính tồn':'Không theo dõi tồn'}</small>`}${c.history?btn('Lịch sử',`data-product-history="${esc(p.id)}" title="Lịch sử bán từ phần mềm cũ"`):''}${c.readonly?'':btn('Sửa',`data-edit-product="${esc(p.id)}"`)}</td>${lots&&ui.expanded.has(p.id)?lots.filter(l=>Math.abs(l.closing)>1e-9||ui.showZero.has(p.id)).map(l=>`<tr class="pallet-row"><td>↳ ${esc(l.code)}</td><td></td><td>${esc(p.unit)}</td><td class="money">${fmt(l.closing)}</td><td></td><td>${btn('Chi tiết',`data-go-stock="${esc(p.id)}" data-lot="${esc(l.code)}"`)}</td></tr>`).join('')+(lots.some(l=>Math.abs(l.closing)<=1e-9)?`<tr class="pallet-row zero-toggle-row"><td>${btn(ui.showZero.has(p.id)?`Ẩn ${lots.filter(l=>Math.abs(l.closing)<=1e-9).length} pallet tồn 0`:`↳ Hiện ${lots.filter(l=>Math.abs(l.closing)<=1e-9).length} pallet tồn 0`,`data-show-zero="${esc(p.id)}"`)}</td><td></td><td></td><td></td><td></td><td></td></tr>`:''):''}`).join('')||'<tr><td colspan="6">Không có mã hàng phù hợp.</td></tr>'}</tbody></table></div><p class="runout-note">Tồn kho tính đến hôm nay. <b>Dự kiến hết hàng</b> = tồn kho ÷ lượng bán trung bình/ngày trong ${RUNOUT_DAYS} ngày gần nhất (bán hàng trừ hàng khách trả; không tính nhập, kiểm kê, xuất huỷ). <span class="runout red">Đỏ</span>: hết trong ≤ 15 ngày · <span class="runout amber">Cam</span>: 16–30 ngày · Không bán trong ${RUNOUT_DAYS} ngày: “Chậm bán”.</p>`;
 }else if(view==='stockcard'){
 const p=s.products.find(p=>p.id===ui.product);if(!p)return html+'<p>Chưa có mã hàng.</p></section>';
 const all=palletLedger(s,p,ui.to).moves.filter(m=>!ui.pallet||m.palletCode===ui.pallet),opening=all.filter(m=>m.date<ui.from).reduce((n,m)=>n+(m.type==='receipt'?m.qty:-m.qty),0),moves=chronological(all.filter(m=>m.date>=ui.from)),incoming=sum(moves.filter(m=>m.type==='receipt'),'qty'),outgoing=sum(moves.filter(m=>m.type!=='receipt'),'qty');let run=opening;
 html+=`<h3>${esc(p.code)} · ${esc(p.name)}</h3>`+cards(['Tồn đầu','Nhập trong kỳ','Xuất trong kỳ','Tồn cuối'],[opening,incoming,outgoing,opening+incoming-outgoing],p.unit);
 const custName=new Map(s.customers.map(x=>[x.id,x.name]));
 const selected=ui.selected[view]||moves.at(-1)?.id,doc=[...s.inventoryDocs,...s.orders].find(d=>d.id===selected);
 html+=`<div class="master-detail"><div class="data-card"><table class="data-table" id="red-export-table"><thead><tr><th>Thời gian</th><th>Chứng từ</th><th>Pallet</th><th>Khách hàng / NCC</th><th class="money">Đơn giá</th><th>Nhập</th><th>Xuất</th><th>Tồn</th></tr></thead><tbody>${moves.map(m=>{run+=m.type==='receipt'?m.qty:-m.qty;return `<tr class="${m.id===selected?'selected-row':''}"><td>${esc(m.at?docTime({date:m.date,soldAt:m.at}):dmy(m.date))}</td><td>${btn(esc(m.docNo),`data-red-select="${esc(m.id)}"`)}</td><td>${esc(m.palletCode)}</td><td>${esc(custName.get(m.customerId)||m.party||'')}</td><td class="money">${m.price===null||m.price===undefined||m.price===''?'—':fmt(m.price)}</td><td>${m.type==='receipt'?fmt(m.qty):'—'}</td><td>${m.type!=='receipt'?fmt(m.qty):'—'}</td><td>${fmt(run)}</td></tr>`}).reverse().join('')}<tr><td colspan="7">Đầu kỳ</td><td class="money">${fmt(opening)}</td></tr></tbody></table></div><aside class="detail-pane">${docDetails(s,doc,c)}</aside></div>`;
 }else{
 const cd=commonData(c),custName=new Map([...(cd?.customers||[]),...s.customers].map(x=>[x.id,x.name])),diffCache=new Map(),partyOf=d=>d.reason===ADJUSTMENT&&d.type!=='debt'&&d.type!=='sale'?(diffCache.has(d.id)?diffCache.get(d.id):(diffCache.set(d.id,countDiff(s,d)),diffCache.get(d.id))):custName.get(d.customerId)||d.supplier||d.party||'',term=ui.search.trim().toLocaleLowerCase('vi');
 const docs=[...s.inventoryDocs,...(s.debtAdjustments||[]).map(d=>({...d,type:'debt'})),...s.orders.map(d=>({...d,type:'sale'})),...(s.cashVouchers||[]).map(d=>({...d,type:'cash'})),...(cd?[...(cd.debtAdjustments||[]).map(d=>({...d,type:'debt',_common:true})),...(cd.cashVouchers||[]).map(d=>({...d,type:'cash',_common:true}))].filter(d=>khoOf(d,COMMON)===c.scope):[])].filter(d=>d.date>=ui.from&&d.date<=ui.to&&docTypeIs(d,ui.type)&&(!ui.customer||d.customerId===ui.customer)&&(!ui.docProduct||(d.lines||[]).some(l=>l.productId===ui.docProduct))&&(ui.status==='all'||d.status===ui.status)&&(!term||(String(d.docNo||d.orderNo||d.no||'')+' '+partyOf(d)).toLocaleLowerCase('vi').includes(term)));
 // Sort and page the data, render only the 100 rows of the current page (tens of thousands
 // of documents in a wide date range made the page freeze).
 const typeText=d=>d.returnOrderId||d.returnSource?'Trả hàng':d.reason===ADJUSTMENT&&(d.type==='receipt'||d.type==='issue')?'Kiểm kê':d.type==='debt'&&d.kind==='discount'?'Chiết khấu thanh toán':d.type==='debt'&&d.kind==='transfer'?'Kết chuyển công nợ':d.type==='cash'?(d.kind==='receipt'?'Phiếu thu':'Phiếu chi'):{sale:'Bán hàng',receipt:'Nhập hàng',issue:'Xuất khác',debt:'Điều chỉnh công nợ'}[d.type]||'';
 const docNoOf=d=>String(d.docNo||d.orderNo||d.no||''),{col,dir}=ui.docSort;
 const key=[d=>d.date+' '+String(Date.parse(d.soldAt||d.createdAt||'')||0).padStart(15,'0')+' '+docNoOf(d),docNoOf,typeText,d=>String(d.status||''),partyOf][col]||(d=>d.date);
 const collator=new Intl.Collator('vi',{numeric:true}),plain=(x,y)=>x<y?-1:x>y?1:0,cmp=col>=2?collator.compare:plain;
 docs.sort((a,b)=>dir*cmp(String(key(a)),String(key(b))));
 const PAGE=100,pages=Math.max(1,Math.ceil(docs.length/PAGE));ui.docPage=Math.min(Math.max(1,ui.docPage||1),pages);
 const shown=docs.slice((ui.docPage-1)*PAGE,ui.docPage*PAGE);
 const selected=docs.find(d=>d.id===ui.selected[view])||shown[0];
 const th=(label,i)=>`<th class="tt-th${col===i?' tt-sorted':''}" data-doc-sort="${i}" title="Bấm để sắp xếp">${label}<span class="tt-arrow">${col===i?(dir>0?' ▲':' ▼'):''}</span></th>`;
 const pager=docs.length>PAGE?`<div class="tt-pager"><span>${fmt((ui.docPage-1)*PAGE+1)}–${fmt(Math.min(ui.docPage*PAGE,docs.length))} / ${fmt(docs.length)} chứng từ</span><span class="tt-nav"><button type="button" class="btn outline small" data-doc-page="1" ${ui.docPage===1?'disabled':''}>«</button><button type="button" class="btn outline small" data-doc-page="${ui.docPage-1}" ${ui.docPage===1?'disabled':''}>‹ Trước</button><label>Trang <input type="number" min="1" max="${pages}" value="${ui.docPage}" data-doc-goto> / ${fmt(pages)}</label><button type="button" class="btn outline small" data-doc-page="${ui.docPage+1}" ${ui.docPage===pages?'disabled':''}>Sau ›</button><button type="button" class="btn outline small" data-doc-page="${pages}" ${ui.docPage===pages?'disabled':''}>»</button></span></div>`:docs.length?`<div class="tt-pager"><span>${fmt(docs.length)} chứng từ</span></div>`:'';
 html+=`<div class="master-detail doc-md"><div class="data-card"><table class="data-table" id="doc-list"><thead><tr>${th('Thời gian',0)}${th('Chứng từ',1)}${th('Khách hàng / NCC',4)}${th('Loại / Lý do',2)}${th('Trạng thái',3)}</tr></thead><tbody>${shown.map(d=>`<tr class="${d.id===selected?.id?'selected-row':''}"><td>${esc(docTime(d))}</td><td>${btn(esc(d.docNo||d.orderNo||d.no),`data-red-select="${esc(d.id)}"`)}</td><td class="doc-party-cell${d.customerId?'':' muted'}">${esc(partyOf(d))}</td><td>${typeText(d)}<small>${esc((d.category||reasonText(d.reason)))}</small></td><td>${badge(d)}</td></tr>`).join('')||'<tr><td colspan="5">Không có chứng từ.</td></tr>'}</tbody></table>${pager}</div><aside class="detail-pane">${selected?._common?docDetails({orders:[],inventoryDocs:[],products:[],customers:[],cashAccounts:[],...cd},selected,{...c,readonly:true}).replace(/<button[^>]*data-red-detail[^>]*>[^<]*<\/button>/,'')+`<p class="muted">Phiếu ở sổ chung (ghi cho kho này).</p>${btn('Mở chi tiết / sửa',`data-red-common="${esc(selected.id)}"`)}`:docDetails(s,selected,c)}</aside></div>`;
 }
 return html+'</section>';
}
export function bindOperations(s,view,c){
 const root=document.querySelector('.modern-page');if(!root)return;
 root.querySelector('[data-red-field="search"]')?.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();root.querySelector('[data-red-apply]').click()}});
// Ô khách hàng ở trang Chứng từ: ô tìm theo tên như ô mã hàng; chọn xong lọc ngay.
 {const cs=root.querySelector('select[data-red-field="customer"]');if(cs&&c.enhanceSelect){c.enhanceSelect(cs,'customer');cs.addEventListener('change',()=>root.querySelector('[data-red-apply]')?.click())}}
 {const ps=root.querySelector('select[data-red-field="docProduct"]');if(ps&&c.enhanceSelect){c.enhanceSelect(ps,'product');ps.addEventListener('change',()=>root.querySelector('[data-red-apply]')?.click())}}
 root.querySelector('[data-red-apply]').onclick=()=>{for(const el of root.querySelectorAll('[data-red-field]'))ui[el.dataset.redField]=el.value;if(!ui.from||!ui.to||ui.from>ui.to)return c.toast('Khoảng ngày không hợp lệ');ui.docPage=1;c.render()};
 const preset=root.querySelector('[data-red-preset]');if(preset)preset.onchange=e=>{const d=new Date(),day=c.now();ui.to=day;ui.from=e.target.value==='day'?day:e.target.value==='quarter'?`${d.getFullYear()}-${String(Math.floor(d.getMonth()/3)*3+1).padStart(2,'0')}-01`:day.slice(0,8)+'01';c.render()};
 const product=root.querySelector('#red-product');if(product){product.onchange=()=>{ui.product=product.value;ui.pallet='';c.render()};c.enhanceSelect(product,'product')}
 root.querySelectorAll('[data-stock-action]').forEach(b=>b.onclick=()=>c.stockAction(b.dataset.stockAction));root.querySelectorAll('[data-kv-stockcount]').forEach(b=>b.onclick=()=>c.stockCount?.());
 root.querySelector('[data-runout-soon]')?.addEventListener('click',()=>{ui.soon=!ui.soon;c.render()});root.querySelectorAll('[data-expand]').forEach(b=>b.addEventListener('click',e=>{if(!PHONE.matches||e.__mcSheet)return;e.stopImmediatePropagation();productSheet(b,c)},true));root.querySelectorAll('[data-expand]').forEach(b=>b.onclick=()=>{ui.expanded.has(b.dataset.expand)?ui.expanded.delete(b.dataset.expand):ui.expanded.add(b.dataset.expand);c.render()});root.querySelectorAll('[data-show-zero]').forEach(b=>b.onclick=()=>{const k=b.dataset.showZero;ui.showZero.has(k)?ui.showZero.delete(k):ui.showZero.add(k);c.render()});
 root.querySelector('[data-merge-products]')?.addEventListener('click',()=>c.mergeProducts());
 root.querySelectorAll('[data-product-history]').forEach(b=>b.onclick=()=>c.productHistory(b.dataset.productHistory));
 root.querySelectorAll('[data-edit-product]').forEach(b=>b.onclick=()=>c.editProduct(b.dataset.editProduct));
 root.querySelectorAll('[data-go-stock]').forEach(b=>b.onclick=()=>{c.stock(b.dataset.goStock,b.dataset.lot||'')});
 root.querySelectorAll('[data-red-select]').forEach(b=>b.onclick=()=>{ui.selected[view]=b.dataset.redSelect;ui.scrollDetail=PHONE.matches;c.render()});if(ui.scrollDetail){ui.scrollDetail=false;requestAnimationFrame(()=>root.querySelector('.detail-pane')?.scrollIntoView({block:'start',behavior:'smooth'}))}root.querySelectorAll('[data-red-common]').forEach(b=>b.onclick=()=>commonBook.data&&c.commonRecord?.(commonBook.data,b.dataset.redCommon,()=>{commonBook.at=0;c.render()}));
 root.querySelectorAll('[data-doc-sort]').forEach(h=>h.onclick=()=>{const i=Number(h.dataset.docSort);ui.docSort=ui.docSort.col===i?{col:i,dir:-ui.docSort.dir}:{col:i,dir:i===0?-1:1};ui.docPage=1;c.render()});
 root.querySelectorAll('[data-doc-page]').forEach(b=>b.onclick=()=>{ui.docPage=Number(b.dataset.docPage);c.render();root.querySelector('#doc-list')?.scrollIntoView({block:'nearest'})});
 root.querySelector('[data-doc-goto]')?.addEventListener('change',e=>{ui.docPage=Number(e.target.value)||1;c.render()});
 root.querySelectorAll('[data-red-detail]').forEach(b=>b.onclick=()=>c.detail(b.dataset.redDetail));
 root.querySelectorAll('[data-red-customer]').forEach(b=>b.onclick=()=>c.customerDebt?.(b.dataset.redCustomer));
 root.querySelectorAll('[data-red-return-edit]').forEach(b=>b.onclick=()=>c.editReturn?.(b.dataset.redReturnEdit));
 root.querySelectorAll('[data-red-return-delete]').forEach(b=>b.onclick=()=>c.deleteReturn?.(b.dataset.redReturnDelete));
 root.querySelectorAll('[data-red-delete]').forEach(b=>b.onclick=()=>c.deleteSale?.(b.dataset.redDelete));
 root.querySelectorAll('[data-red-doc-cancel]').forEach(b=>b.onclick=()=>c.cancelDoc?.(b.dataset.redDocCancel));
 root.querySelectorAll('[data-red-doc-delete]').forEach(b=>b.onclick=()=>c.deleteDoc?.(b.dataset.redDocDelete));
 root.querySelectorAll('[data-red-cash-cancel]').forEach(b=>b.onclick=()=>c.cancelCash?.(b.dataset.redCashCancel));
 root.querySelectorAll('[data-red-cash-delete]').forEach(b=>b.onclick=()=>c.deleteCash?.(b.dataset.redCashDelete));
 root.querySelectorAll('[data-red-print]').forEach(b=>b.onclick=()=>c.print(s.orders.find(o=>o.id===b.dataset.redPrint)));
 root.querySelectorAll('[data-red-full]').forEach(b=>b.onclick=()=>c.record?.(b.dataset.redFull));
 root.querySelectorAll('[data-red-edit]').forEach(b=>b.onclick=()=>s.orders.some(o=>o.id===b.dataset.redEdit)?c.editSale(b.dataset.redEdit):c.editWarehouse(b.dataset.redEdit));
 root.querySelectorAll('[data-approve]').forEach(b=>b.onclick=async()=>{if(!confirm('Duyệt phiếu này và cập nhật tồn kho?'))return;b.disabled=true;try{await c.approve(b.dataset.approve);c.render();c.toast('Đã duyệt và cập nhật tồn kho')}catch(e){c.toast(e.message);b.disabled=false}});
 root.querySelector('[data-red-export]')?.addEventListener('click',()=>{if(!window.XLSX)return c.toast('Chưa tải được bộ xuất Excel');const book=window.XLSX.utils.table_to_book(exportableTable(root.querySelector('#red-export-table')));window.XLSX.writeFile(book,`${view}-${ui.to}.xlsx`)});
}
export function decorateSales(s,d,c){
 const target=document.querySelector('.sales-screen:not(.purchase-screen) .line-list');if(!target)return;
 const toolbar=document.querySelector('.sales-screen .toolbar'),search=document.createElement('input');search.className='sales-search';search.placeholder='Tìm mã hoặc tên hàng…';search.setAttribute('aria-label','Tìm mã hoặc tên hàng');toolbar.prepend(search);const pick=document.querySelector('#pick-product'),oldPick=pick.onclick;const choose=()=>{oldPick();const input=document.querySelector('#product-search');input.value=search.value;input.dispatchEvent(new Event('input',{bubbles:true}))};pick.onclick=choose;search.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();choose()}};

 target.innerHTML=groupLines(d.lines).map(g=>{const p=s.products.find(p=>p.id===g.productId),lots=availablePallets(s,p,c.now()),mixed=new Set(g.lines.map(l=>Number(l.unitPrice))).size>1;return `<article class="sale-group"><div class="sale-group-head"><div><b class="product-code">${esc(p.code)}</b><small>${esc(p.name)}</small></div><label>Tổng SL<strong>${fmt(g.qty)}</strong></label><label>Đơn giá<input type="text" inputmode="numeric" data-money data-group-price="${esc(p.id)}" value="${mixed?'':moneyValue(Number(g.lines[0].unitPrice))}" placeholder="Nhiều giá"></label><strong>${fmt(g.amount)} ₫</strong>${btn('Thẻ kho',`data-group-stock="${esc(p.id)}"`)}${btn('×',`data-group-remove="${esc(p.id)}"`)}</div><details open><summary>${p.trackStock===false?'Số lượng bán':'Chọn pallet xuất'} · ${fmt(g.qty)} ${esc(p.unit)}</summary><div class="allocation-table">${g.lines.map(l=>`<div class="allocation-row"><select data-line-lot="${esc(l.id)}" ${p.trackStock===false?'hidden':''}><option value="">Chọn pallet</option>${[...new Set([l.palletCode,...lots.map(x=>x.code)].filter(Boolean))].map(code=>`<option value="${esc(code)}" ${code===l.palletCode?'selected':''}>${esc(code)} · tồn ${fmt(lots.find(x=>x.code===code)?.qty||0)}</option>`).join('')}</select><label>SL xuất<input type="number" min="0.001" step="any" data-allocation-qty="${esc(l.id)}" value="${l.qty}"></label>${mixed?`<span>${fmt(l.unitPrice)} ₫</span>`:''}${btn('Bỏ',`data-allocation-remove="${esc(l.id)}"`)}</div>`).join('')}</div>${p.trackStock===false?'':btn('＋ Chọn thêm pallet',`data-group-add="${esc(p.id)}"`)}<span class="allocation-sum">${fmt(g.qty)} = ${g.lines.map(l=>fmt(l.qty)).join(' + ')}</span>${mixed?'<p class="pending-badge">Đơn cũ có nhiều giá: giữ nguyên. Nhập đơn giá chung để áp dụng cho cả mã.</p>':''}</details></article>`}).join('')||'<div class="empty-state"><h3>Chưa có mã hàng</h3><p>Chọn mã hàng rồi phân bổ pallet ngay trong dòng.</p></div>';
 target.querySelectorAll('[data-group-price]').forEach(el=>el.onchange=()=>c.update(x=>x.lines.filter(l=>l.productId===el.dataset.groupPrice).forEach(l=>l.unitPrice=parseMoney(el.value))));
 target.querySelectorAll('[data-allocation-qty]').forEach(el=>el.onchange=()=>c.update(x=>x.lines.find(l=>l.id===el.dataset.allocationQty).qty=Number(el.value)));
 target.querySelectorAll('[data-line-lot]').forEach(el=>el.onchange=()=>c.update(x=>x.lines.find(l=>l.id===el.dataset.lineLot).palletCode=el.value));
 target.querySelectorAll('[data-allocation-remove]').forEach(b=>b.onclick=()=>c.update(x=>x.lines=x.lines.filter(l=>l.id!==b.dataset.allocationRemove)));
 target.querySelectorAll('[data-group-remove]').forEach(b=>b.onclick=()=>c.update(x=>x.lines=x.lines.filter(l=>l.productId!==b.dataset.groupRemove)));
 target.querySelectorAll('[data-group-stock]').forEach(b=>b.onclick=()=>c.stock(b.dataset.groupStock));
 target.querySelectorAll('[data-group-add]').forEach(b=>b.onclick=()=>c.update(x=>{const p=s.products.find(p=>p.id===b.dataset.groupAdd),first=x.lines.find(l=>l.productId===p.id),lot=availablePallets(s,p,c.now()).find(lot=>!x.lines.some(l=>l.productId===p.id&&l.palletCode===lot.code));x.lines.push({id:c.id('line'),productId:p.id,palletCode:lot?.code||'',qty:1,unitPrice:first?.unitPrice||0})}));
}
let selectedCash='';
export function decorateCashbook(s,c){
 const page=document.querySelector('#cash-account')?.closest('.page');if(!page)return;
 const account=page.querySelector('#cash-account'),from=page.querySelector('#cash-from').value,to=page.querySelector('#cash-to').value,ids=account.value==='all'?s.cashAccounts.map(a=>a.id):[account.value];
 const entries=s.cashEntries.filter(e=>ids.includes(e.accountId)),opening=s.cashAccounts.filter(a=>ids.includes(a.id)).reduce((n,a)=>n+Number(a.openingBalance||0),0)+entries.filter(e=>e.date<from).reduce((n,e)=>n+Number(e.amount),0),period=entries.filter(e=>e.date>=from&&e.date<=to),incoming=period.filter(e=>e.amount>0).reduce((n,e)=>n+Number(e.amount),0),outgoing=-period.filter(e=>e.amount<0).reduce((n,e)=>n+Number(e.amount),0);
 page.querySelector('.cash-cards').outerHTML=cards(['Tồn đầu','Tổng thu','Tổng chi','Tồn cuối'],[opening,incoming,outgoing,opening+incoming-outgoing],'₫');
 const tabs=document.createElement('div');tabs.className='cash-tabs';tabs.innerHTML=[{id:'all',name:'Tất cả quỹ'},...s.cashAccounts].map(a=>btn(esc(a.name)+(a.closed?' (đã đóng)':''),`data-account-tab="${esc(a.id)}"`)).join('');page.querySelector('.filters').before(tabs);tabs.querySelectorAll('button').forEach(b=>{b.classList.toggle('active',b.dataset.accountTab===account.value);b.onclick=()=>{account.value=b.dataset.accountTab;page.querySelector('#cash-apply').click()}});
 const tables=[...page.querySelectorAll('.data-card')],headings=[...page.querySelectorAll('.cash-section-title')];if(tables.length<2)return;
 const split=document.createElement('div');split.className='master-detail';const left=document.createElement('div'),right=document.createElement('aside');right.className='detail-pane cash-detail';split.append(left,right);page.append(split);left.append(headings[1],tables[1],headings[0],tables[0]);
 const draw=id=>{selectedCash=id;const v=s.cashVouchers.find(v=>v.id===id);right.innerHTML=docDetails(s,v,{...c,readonly:true});right.querySelectorAll('[data-red-detail]').forEach(b=>b.onclick=()=>c.detail(b.dataset.redDetail));if(v&&!c.readonly){if(v.status!=='cancelled'){const edit=document.createElement('button');edit.className='btn primary';edit.textContent=v.saleOrderId?'Sửa qua đơn bán':'Sửa phiếu';edit.onclick=()=>page.querySelector(`[data-cash-edit="${CSS.escape(v.id)}"]`).click();right.append(edit)}const extra=document.createElement('div');extra.className='page-actions';extra.innerHTML=cashButtons(s,v,c);if(extra.innerHTML){extra.querySelector('[data-red-cash-cancel]')?.addEventListener('click',()=>c.cancelCash(v.id));extra.querySelector('[data-red-cash-delete]')?.addEventListener('click',()=>c.deleteCash(v.id));right.append(extra)}}};
 const buttons=[...page.querySelectorAll('[data-cash-detail]')];buttons.forEach(b=>b.onclick=()=>draw(b.dataset.cashDetail));draw(buttons.find(b=>b.dataset.cashDetail===selectedCash)?.dataset.cashDetail||buttons[0]?.dataset.cashDetail);
}
export function decoratePurchase(s,c){
 const target=document.querySelector('.purchase-screen .line-list');if(!target)return;
 const draft=s.purchaseDrafts.find(d=>d.id===s.activePurchaseId)||s.purchaseDrafts[0],groups=new Map();
 for(const row of [...target.querySelectorAll('[data-purchase-line]')]){
   const line=draft.lines.find(l=>l.id===row.dataset.purchaseLine);if(!line?.productId)continue;
   const p=s.products.find(p=>p.id===line.productId);if(!p)continue;
   let group=groups.get(p.id);if(!group){group=document.createElement('article');group.className='purchase-product-group';group.innerHTML=`<header><strong class="product-code">${esc(p.code)}</strong><span>${esc(p.name)}</span></header><div class="purchase-allocations"></div><button type="button" class="btn mini outline">＋ Thêm dòng lô hàng</button>`;groups.set(p.id,group);target.insertBefore(group,row);group.querySelector('button').onclick=()=>c.add(p.id)}
   group.querySelector('.purchase-allocations').append(row);row.classList.add('nested-purchase');
 }
}
