// Trang "Nhà cung cấp": gộp tất cả kho, bố cục như trang Khách hàng. Bấm tên NCC để xem công nợ
// từng kho, điều chỉnh, thanh toán và bù trừ với khách hàng; mỗi thao tác chọn kho ghi sổ.
import {sumRow} from './table-tools.js';
import {monthSelect,monthPick,monthOf} from './month-select.js';
import {modal} from './compact-ui.js';
import {recordPopup} from './document-view.js';
import {cashActions} from './cash-cancel.js';
import {esc} from './workspace-redesign.js';
import {postVoucher} from './cashbook.js';
import {spacesFor,liveSpaces,debtChanged} from './all-spaces.js';
import {commonSpaceId,commonSpaceName,commonAccounts,prepareCommon,ensureCustomer,totalCustomerDebt,totalSupplierOwed,sharedCustomers} from './common-book.js';
import {reviseSupplierEntry} from './supplier-debt.js';
import {docActions,remoteEdit} from './doc-cancel.js';
import {COMMON,khoField,tagNew,khoOf,khoName,DEFAULT_KHO,KHO_IDS,KHO_LABEL} from './kho-tag.js';
import {ICON} from './debt-consolidated.js';
import {openSupplierPayment} from './multi-payment.js';
import {timeField,readTime} from './debt-adjust-edit.js';
import {supplierAllRows,postSupplierAdjustment,postSupplierOffset,deleteSupplierEntry,saveSupplier,supplierBalance,SUPPLIER_TYPE,fold,personKey,postSupplierDiscount} from './supplier-debt.js';

const NF_VN=new Intl.NumberFormat('vi-VN'),fmt=n=>NF_VN.format(Math.round(Number(n||0)));
const dmy=d=>/^\d{4}-\d{2}-\d{2}$/.test(String(d||''))?`${d.slice(8,10)}/${d.slice(5,7)}/${d.slice(0,4)}`:'—';
const today=()=>new Date(Date.now()+7*3600e3).toISOString().slice(0,10);
const monthRange=v=>{const [y,m]=v.split('-').map(Number);return [v+'-01',v+'-'+String(new Date(Date.UTC(y,m,0)).getUTCDate()).padStart(2,'0')]};
const short=name=>{const t=String(name||'').replace(/^Kho\s+/i,'');return t.charAt(0).toUpperCase()+t.slice(1)};
const money=v=>Math.round(Number(String(v||'0').replace(/[.\s₫đ]/g,'')));
const ui={q:'',range:undefined,onlyActive:true}; // range undefined = lần đầu mở: xem tháng này

// Warehouses shown as columns: every warehouse except Sổ quỹ, which only appears when it has
// supplier payments or records.
const ORDER=['giay','nep','khac','soquy'];
const columnsOf=spaces=>spaces.filter(s=>s.id!=='soquy') /* sổ chung (ẩn): phiếu chia vào kho ghi trên phiếu */.sort((a,b)=>(ORDER.indexOf(a.id)+1||9)-(ORDER.indexOf(b.id)+1||9));

function rowsHtml(spaces,readonly){
  const cols=columnsOf(spaces),range=!!ui.range,q=ui.q.trim().toLocaleLowerCase('vi');
  const dual=new Map(sharedCustomers(spaces).map(x=>[personKey(x.name),x]));
  const list=supplierAllRows(spaces,ui.range?.from||'',ui.range?.to||'').filter(r=>(!ui.onlyActive||r.list.length||Math.abs(r.opening)>0.5||Math.abs(r.closing)>0.5)&&(!q||`${r.code} ${r.name} ${r.phone}`.toLocaleLowerCase('vi').includes(q)));
  const body=list.map((r,i)=>`<tr><td class="c-stt">${i+1}</td><td class="c-code">${esc(r.code||'—')}</td><td class="c-name"><button type="button" class="link-btn" data-sup-open="${esc(r.key)}">${esc(r.name)}</button>${dual.has(personKey(r.name))?`<span class="dual-chip" title="Nhà cung cấp này cũng là khách hàng (cùng tên). Có thể bù trừ công nợ.">Cũng là khách · khách nợ ${fmt(dual.get(personKey(r.name)).debt)} ₫</span>`:''}</td>${range?`<td class="money">${fmt(r.opening)} ₫</td><td class="money">${fmt(r.increase)} ₫</td><td class="money">${fmt(r.decrease)} ₫</td>`:''}<td class="money ${r.closing>0?'debt':''}">${fmt(r.closing)} ₫</td>${cols.map(s=>`<td class="money">${r.per[s.id]?fmt(r.per[s.id].closing)+' ₫':'—'}</td>`).join('')}<td class="c-date">${dmy(r.last)}</td><td class="money">${fmt(r.purchases)} ₫</td><td class="money">${fmt(r.paid)} ₫</td><td class="money">${fmt(r.offset)} ₫</td><td>${readonly?'':`<button type="button" class="btn mini outline" data-sup-edit="${esc(r.key)}">Sửa</button>`}</td></tr>`).join('');
  return body||`<tr><td colspan="${(range?11:8)+cols.length}">Không tìm thấy nhà cung cấp.</td></tr>`;
}

// Page markup (rendered by app.js).
export function supplierPage(c){
  if(ui.range===undefined){const t=c.now();ui.range={from:t.slice(0,8)+'01',to:t,month:t.slice(0,7)}}
  const e=spacesFor('suppliers',c),spaces=liveSpaces(e,c),range=!!ui.range;
  const head=`<div class="page-head"><div><h1>Nhà cung cấp</h1><p>Công nợ phải trả · gộp tất cả kho</p></div><div class="page-actions">${c.readonly?'':'<button type="button" class="btn primary" id="sup-add">＋ Thêm nhà cung cấp</button>'}</div></div>`;
  if(e.error)return `<section class="page supplier-page">${head}<p class="cloud-error">Không tải được số liệu các kho: ${esc(e.error)}</p></section>`;
  if(!spaces)return `<section class="page supplier-page">${head}<p>Đang tải số liệu các kho…</p></section>`;
  const cols=columnsOf(spaces),SUM=' class="money" data-sum="money"';
  const cells=[null,null,null,...(range?['money','money','money']:[]),'money',...cols.map(()=>'money'),null,'money','money','money',null];
  const debt=range?`<th${SUM}>Nợ đầu kỳ (${dmy(ui.range.from)})</th><th${SUM}>Tăng trong kỳ</th><th${SUM}>Giảm trong kỳ</th><th${SUM}>Nợ cuối kỳ (${dmy(ui.range.to)})</th>`:`<th${SUM}>Nợ phải trả hiện tại</th>`;
  return `<section class="page supplier-page">${head}
  <div class="customer-toolbar"><label class="searchbox"><span>⌕</span><input id="sup-search" placeholder="Tìm tên, mã, điện thoại…" value="${esc(ui.q)}"></label><span>Bấm tên để xem chi tiết từng kho, thanh toán và bù trừ</span></div>
  <div class="customer-period filters"><b>Công nợ theo kỳ</b><label class="inline-field">Tháng ${monthSelect('id="sup-month"',ui.range?.from,ui.range?.to)}</label><label class="inline-field">Từ <input type="date" id="sup-from" value="${ui.range?.from||''}"></label><label class="inline-field">Đến <input type="date" id="sup-to" value="${ui.range?.to||''}"></label><button type="button" class="btn primary" id="sup-apply">Xem công nợ</button>${range?'<button type="button" class="btn outline" id="sup-clear">Bỏ lọc kỳ</button>':''}<label class="inline-field"><input type="checkbox" id="sup-active" ${ui.onlyActive?'checked':''}> Chỉ NCC có số dư / phát sinh</label></div>
  <div class="data-card customer-table-wrap"><table id="supplier-table" class="data-table customer-table" data-tt="suppliers"><thead>${sumRow(cells)}<tr><th class="c-stt" data-tt-off>STT</th><th class="c-code">Mã NCC</th><th class="c-name">Tên nhà cung cấp</th>${debt}${cols.map(s=>`<th${SUM}>${esc(short(s.name))} <small>cuối kỳ</small></th>`).join('')}<th class="c-date">Giao dịch cuối</th><th${SUM}>Mua hàng</th><th${SUM}>Đã thanh toán</th><th${SUM}>Bù trừ</th><th></th></tr></thead><tbody id="supplier-rows">${rowsHtml(spaces,c.readonly)}</tbody></table></div>
  <p class="customer-footnote">Nợ phải trả = nợ đầu kỳ + mua hàng + điều chỉnh − thanh toán − bù trừ, cộng tất cả kho. Mua hàng = Σ (số lượng × giá nhập − giảm giá) của phiếu "Nhập mua hàng" đã ghi sổ; thanh toán lấy từ phiếu chi "Trả nhà cung cấp" (đúng tên NCC). Bù trừ làm giảm đồng thời nợ NCC và nợ khách hàng đã chọn, tính trên tổng nợ mọi kho và ghi vào sổ chung (Sổ quỹ).</p></section>`;
}

// Event handlers for the page (called after each render).
export function bindSupplierPage(c){
  const q=sel=>document.querySelector(sel);
  q('#sup-add')?.addEventListener('click',()=>supplierForm(null,c));
  if(!q('#supplier-table'))return;
  const spaces=()=>liveSpaces(spacesFor('suppliers',c),c);
  q('#sup-search').oninput=e=>{ui.q=e.target.value;q('#supplier-rows').innerHTML=rowsHtml(spaces(),c.readonly)};
  q('#sup-active').onchange=e=>{ui.onlyActive=e.target.checked;q('#supplier-rows').innerHTML=rowsHtml(spaces(),c.readonly)};
  q('#sup-month').onchange=e=>{if(!e.target.value)return;const [f,t]=monthPick(e.target.value);q('#sup-from').value=f;q('#sup-to').value=t;q('#sup-apply').click()};
  q('#sup-apply').onclick=()=>{const f=q('#sup-from').value,t=q('#sup-to').value;if(!f||!t||f>t)return c.toast('Chọn khoảng ngày hợp lệ (hoặc chọn tháng).');const mv=q('#sup-month').value;ui.range={from:f,to:t,month:monthOf(f,t)};c.render()};
  q('#sup-clear')?.addEventListener('click',()=>{ui.range=null;c.render()});
  q('#supplier-table').onclick=e=>{
    const open=e.target.closest('[data-sup-open]');if(open)return openSupplierDebt(open.dataset.supOpen,c);
    const edit=e.target.closest('[data-sup-edit]');if(edit)supplierForm(edit.dataset.supEdit,c);
  };
}

const reloadPage=c=>{debtChanged();c.render()};

// Thêm / sửa NCC: tên, điện thoại, địa chỉ và một số nợ đầu kỳ chung (ghi vào sổ chung).
async function supplierForm(key,c){
  let spaces;try{spaces=await c.loadAllSpaces()}catch(e){return c.toast('Không tải được số liệu các kho: '+e.message)}
  const existing=key?supplierAllRows(spaces).find(r=>r.key===key):null,target=commonSpaceId(spaces,c);
  const recOf=s=>(s.data?.suppliers||[]).find(r=>fold(r.name)===key);
  const common=key?recOf(spaces.find(s=>s.id===target)||{}):null;
  const others=key?spaces.filter(s=>s.id!==target&&Number(recOf(s)?.openingPayable||0)):[];
  const m=modal(existing?`Sửa ${existing.name}`:'Thêm nhà cung cấp');
  m.body.innerHTML=`<form><div class="form-grid"><label>Tên nhà cung cấp<input name="name" required value="${esc(existing?.name||'')}" ${existing?'readonly title="Tên dùng để khớp phiếu nhập và phiếu chi, không đổi được"':''}></label><label>Điện thoại<input name="phone" value="${esc(existing?.phone||'')}"></label><label>Địa chỉ<input name="address" value="${esc(existing?.address||'')}"></label><label>Nợ đầu kỳ (₫) — số còn phải trả<input name="opening" inputmode="numeric" data-money="signed" value="${fmt(common?.openingPayable||0)}"></label><label>Nợ đầu kỳ ghi cho kho<select name="openingKho">${KHO_IDS.map(k=>`<option value="${k}" ${k===(common?.openingKho||DEFAULT_KHO)?'selected':''}>${esc(khoName(k))}</option>`).join('')}</select></label></div>
  ${others.length?`<p class="muted">Đầu kỳ đã nhập riêng ở kho trước đây (vẫn được cộng vào tổng): ${others.map(s=>`${esc(s.name)} ${fmt(recOf(s).openingPayable)} ₫`).join(' · ')}.</p>`:''}
  <p class="cloud-error" data-error role="alert"></p><div class="modal-actions"><button type="button" class="btn outline" data-close>Huỷ</button><button class="btn primary">Lưu</button></div></form>`;
  m.body.querySelector('[data-close]').onclick=m.close;
  const form=m.body.querySelector('form');
  form.onsubmit=async e=>{e.preventDefault();const v=Object.fromEntries(new FormData(form)),b=form.querySelector('.btn.primary');if(b.disabled)return;b.disabled=true;
    try{
      const name=String(v.name||'').trim(),k=fold(name);if(!k)throw Error('Nhập tên nhà cung cấp.');
      if(!existing&&supplierAllRows(spaces).some(r=>r.key===k))throw Error('Đã có nhà cung cấp tên này.');
      const opening=money(v.opening);if(!Number.isSafeInteger(opening))throw Error('Nợ đầu kỳ phải là số nguyên đồng.');
      await c.updateSpace(target,next=>saveSupplier(next,{name,phone:v.phone,address:v.address,openingPayable:opening,openingKho:v.openingKho===DEFAULT_KHO?'':v.openingKho,code:existing?.code||''},c.id('ncc')));
      m.close();c.toast('Đã lưu nhà cung cấp');reloadPage(c);
    }catch(err){form.querySelector('[data-error]').textContent=err.message}finally{b.disabled=false}};
}

// Popup: công nợ một NCC trên tất cả kho, theo kỳ; điều chỉnh / thanh toán / bù trừ chọn kho.
// Bố cục giống popup công nợ khách: thanh trên cùng (treo khi cuộn) gồm lọc kho + cụm 4 nút, kỳ và loại phiếu.
export async function openSupplierDebt(key,c){
  const m=modal('Công nợ NCC');m.root.querySelector('.commerce-dialog')?.classList.add('debt-all-dialog');let spaces=null,kho='',type='all';
  let from=ui.range?.from||today().slice(0,8)+'01',to=ui.range?.to||today();
  const title=m.root.querySelector('h2'),editBtn=document.createElement('button');editBtn.type='button';editBtn.className='btn outline mini cust-edit-btn';editBtn.textContent='✎ Sửa thông tin';editBtn.hidden=!!c.readonly;title.after(editBtn);
  editBtn.onclick=()=>supplierForm(key,c);
  const load=async()=>{m.body.innerHTML='<p>Đang tải số liệu các kho…</p>';try{spaces=await c.loadAllSpaces()}catch(e){m.body.innerHTML=`<p class="cloud-error">${esc(e.message)}</p>`;return}draw()};
  const draw=()=>{
    const r=supplierAllRows(spaces,from,to).find(x=>x.key===key);if(!r){m.body.innerHTML='<p>Không tìm thấy nhà cung cấp.</p>';return}
    title.textContent=`Công nợ NCC · ${r.name} (${kho?KHO_LABEL[kho]:'tất cả kho'})`;
    const zero={opening:0,increase:0,decrease:0,closing:0},t=kho?(r.per[kho]||zero):r;
    const cols=columnsOf(spaces),list=r.list.filter(e=>e.date>=from&&e.date<=to&&(!kho||e.kho===kho));
    let run=t.opening;const rows=list.map(e=>{run+=e.amount;return {...e,balance:run}}),view=rows.filter(e=>type==='all'||e.type===type).reverse();
    const admin=c.role==='admin'&&!c.readonly,write=!c.readonly;
    m.body.innerHTML=`<div class="debt-sticky-bar debt-bar2">
      <div class="debt-bar-row"><div class="seg" role="group" aria-label="Lọc kho">${[['','Tất cả kho'],...KHO_IDS.map(k=>[k,short(KHO_LABEL[k])])].map(([k,l])=>`<button type="button" class="${kho===k?'on':''}" data-sup-kho="${k}">${esc(l)}</button>`).join('')}</div>
        <div class="debt-act-cluster">${write?`<button class="btn primary" data-sup-act="pay">${ICON.pay}Thanh toán</button><button class="btn outline" data-sup-act="adjust">${ICON.edit}Điều chỉnh</button><button class="btn outline" data-sup-act="discount">${ICON.calc}Chiết khấu TT</button><button class="btn outline" data-sup-act="offset">${ICON.swap}Bù trừ</button>`:''}<button class="btn outline" data-sup-export>${ICON.xls}Xuất Excel</button></div></div>
      <div class="debt-bar-row filters-row"><label class="inline-field">Tháng ${monthSelect('data-sup-month',from,to)}</label><label class="inline-field">Từ <input type="date" data-sup-from value="${from}"></label><label class="inline-field">Đến <input type="date" data-sup-to value="${to}"></label><label class="inline-field">Loại chứng từ <select data-sup-type><option value="all">Tất cả</option>${Object.entries(SUPPLIER_TYPE).map(([k,l])=>`<option value="${k}" ${k===type?'selected':''}>${esc(l)}</option>`).join('')}</select></label><button class="btn primary" data-sup-filter>Xem</button></div></div>
    ${(()=>{const d=sharedCustomers(spaces).find(x=>personKey(x.name)===personKey(r.name));return d?`<p class="dual-note">NCC này cũng là khách hàng <b>${esc(d.code)} · ${esc(d.name)}</b>: khách còn nợ mình <b>${fmt(d.debt)} ₫</b>. Bù trừ được tối đa <b>${fmt(Math.max(0,Math.min(d.debt,r.closing)))} ₫</b>. <button type="button" class="link-btn" data-sup-customer="${esc(d.key)}">Xem công nợ khách →</button></p>`:''})()}
    <div class="overview-cards">${[['Nợ đầu kỳ',t.opening],['Tăng trong kỳ',t.increase],['Giảm trong kỳ',t.decrease],['Nợ cuối kỳ',t.closing]].map(([l,n])=>`<article><span>${l}</span><strong>${fmt(n)} ₫</strong></article>`).join('')}</div>
    ${kho?'':`<div class="commerce-table"><table class="data-table debt-space-table"><thead><tr><th>Kho</th><th class="money">Nợ đầu kỳ</th><th class="money">Tăng</th><th class="money">Giảm</th><th class="money">Nợ cuối kỳ</th></tr></thead><tbody>${cols.map(s=>{const p=r.per[s.id]||zero;return `<tr><td>${esc(s.name)}</td><td class="money">${fmt(p.opening)}</td><td class="money">${fmt(p.increase)}</td><td class="money">${fmt(p.decrease)}</td><td class="money ${p.closing>0?'debt':''}"><b>${fmt(p.closing)}</b></td></tr>`}).join('')}</tbody></table></div>`}
    <p class="muted debt-doc-hint">Bấm số chứng từ để xem đầy đủ${write?' và sửa':''}.</p>
    <div class="commerce-table"><table class="data-table debt-table" id="sup-detail"><thead><tr><th>Ngày</th><th>Kho</th><th>Chứng từ</th><th>Loại</th><th class="money">Tăng nợ</th><th class="money">Giảm nợ</th><th class="money">Dư nợ${kho?'':' (tổng)'}</th>${admin?'<th></th>':''}</tr></thead><tbody>
    ${view.map(e=>`<tr><td>${dmy(e.date)}</td><td>${esc(short(e.spaceName))}</td><td>${e.no?`<button type="button" class="link-btn" data-sup-doc="${esc(e.space)}|${esc(e.id)}">${esc(e.no)}</button>`:'—'}</td><td title="${esc(e.note)}">${esc(SUPPLIER_TYPE[e.type]||e.type)}${e.note&&e.note!==SUPPLIER_TYPE[e.type]?`<small class="muted"> · ${esc(e.note)}</small>`:''}</td><td class="money">${e.amount>0?fmt(e.amount):'—'}</td><td class="money">${e.amount<0?fmt(-e.amount):'—'}</td><td class="money">${fmt(e.balance)}</td>${admin?`<td>${['offset','adjustment','discount'].includes(e.type)?`<button class="btn mini outline danger-btn" data-sup-del="${esc(e.space)}|${esc(e.id)}">Xoá</button>`:''}</td>`:''}</tr>`).join('')||`<tr><td colspan="${admin?8:7}">Không có phát sinh trong khoảng ngày này.</td></tr>`}
    <tr class="debt-opening"><td colspan="6">Nợ đầu kỳ (${dmy(from)})</td><td class="money">${fmt(t.opening)}</td>${admin?'<td></td>':''}</tr>
    </tbody></table></div><p class="muted">Mua hàng và thanh toán sửa ở chứng từ gốc (Nhập hàng, Sổ quỹ). Điều chỉnh và bù trừ có thể xoá khi cần, có lý do.</p>`;
    m.body.querySelectorAll('[data-sup-kho]').forEach(b=>b.onclick=()=>{kho=b.dataset.supKho;draw()});
    m.body.querySelector('[data-sup-type]').onchange=e=>{type=e.target.value;draw()};
    m.body.querySelector('[data-sup-export]').onclick=()=>{if(!window.XLSX)return c.toast('Chưa tải được bộ xuất Excel');const book=window.XLSX.utils.book_new();window.XLSX.utils.book_append_sheet(book,window.XLSX.utils.table_to_sheet(m.body.querySelector('#sup-detail')),'Chi tiet');window.XLSX.writeFile(book,`Cong-no-NCC-${from}-${to}.xlsx`)};
    const q=s=>m.body.querySelector(s);
    q('[data-sup-filter]').onclick=()=>{const f=q('[data-sup-from]').value,t=q('[data-sup-to]').value;if(!f||!t||f>t)return c.toast('Khoảng ngày không hợp lệ');from=f;to=t;draw()};
    q('[data-sup-month]').onchange=e=>{if(!e.target.value)return;[from,to]=monthPick(e.target.value);draw()};
    m.body.querySelectorAll('[data-sup-doc]').forEach(b=>b.onclick=()=>{const [sid,id]=b.dataset.supDoc.split('|'),own=sid===c.scope,data=own?c.getState():spaces.find(x=>x.id===sid)?.data;if(data)recordPopup(data,id,{...(own?c:{readonly:c.readonly,...remoteEdit(c,sid)}),...cashActions(c,sid,()=>after()),...docActions(c,sid,()=>after()),...(c.readonly?{}:{editSupplier:e=>openSupplierEdit(c,sid,e,()=>after())})})});
    q('[data-sup-customer]')?.addEventListener('click',e=>import('./debt-consolidated.js').then(x=>x.openConsolidatedDebt(c,e.target.dataset.supCustomer)));
    const after=()=>{reloadPage(c);load()};
    m.body.querySelectorAll('[data-sup-act]').forEach(b=>b.onclick=()=>({adjust:()=>adjustForm(r.name,c,spaces,after),pay:()=>payForm(r.name,c,spaces,after),discount:()=>discountForm(r.name,c,spaces,after),offset:()=>offsetForm(key,r.name,c,spaces,after)})[b.dataset.supAct]());
    m.body.querySelectorAll('[data-sup-del]').forEach(b=>b.onclick=async()=>{const reason=(prompt('Lý do xoá phiếu này:')||'').trim();if(!reason)return c.toast('Chưa xoá: cần ghi lý do.');const [sid,id]=b.dataset.supDel.split('|');
      try{await c.updateSpace(sid,next=>deleteSupplierEntry(next,id,{reason,by:c.username||''}));c.render();c.toast('Đã xoá phiếu');after()}catch(err){c.toast(err.message)}});
  };
  await load();
}

// Sửa phiếu điều chỉnh công nợ NCC / bù trừ (mở từ popup chứng từ). Phiếu nằm ở kho spaceId.
export function openSupplierEdit(c,spaceId,e,done){
  const offset=e.type==='offset',disc=e.type==='discount',m=modal(`Sửa ${offset?'phiếu bù trừ':disc?'chiết khấu thanh toán NCC':'điều chỉnh công nợ NCC'} · ${e.docNo||''}`);
  m.body.innerHTML=`<form class="form-grid"><label>Ngày<input name="date" type="date" value="${esc(e.date)}" required></label>${spaceId===COMMON?khoField(e.kho):''}<label>Số tiền (₫)<input name="amount" inputmode="numeric" data-money value="${fmt(Math.abs(Number(e.amount||0)))}" required></label>${offset||disc?'':`<label>Loại<select name="increase"><option value="1" ${e.amount>0?'selected':''}>Tăng nợ phải trả</option><option value="" ${e.amount<0?'selected':''}>Giảm nợ phải trả</option></select></label>`}<label>Diễn giải<input name="note" value="${esc(e.reason||'')}"></label>${offset?'<p class="muted full-row">Sửa số tiền bù trừ thì nợ NCC và nợ của khách cùng đổi theo.</p>':''}<p class="cloud-error" data-error role="alert"></p><div class="modal-actions"><button type="button" class="btn outline" data-close>Đóng</button><button class="btn primary" type="submit">Lưu thay đổi</button></div></form>`;
  const form=m.body.querySelector('form');m.body.querySelector('[data-close]').onclick=m.close;
  form.onsubmit=async ev=>{ev.preventDefault();const b=form.querySelector('[type="submit"]');if(b.disabled)return;b.disabled=true;
    try{const v=Object.fromEntries(new FormData(form));let totals=null;
      if(offset){const spaces=await c.loadAllSpaces(),cu=(spaces.find(x=>x.id===spaceId)?.data?.customers||[]).find(x=>x.id===e.customerId);totals={owed:totalSupplierOwed(spaces,e.supplierKey),due:cu?totalCustomerDebt(spaces,cu.gid||cu.id):0}}
      await c.updateSpace(spaceId,next=>reviseSupplierEntry(next,e.id,{date:v.date,amount:money(v.amount),increase:!!v.increase,note:v.note,kho:v.kho},{by:c.username||'',totals}));
      debtChanged();m.close();c.render?.();c.toast?.('Đã sửa phiếu '+(e.docNo||''));done?.();
    }catch(err){form.querySelector('[data-error]').textContent=err.message}finally{b.disabled=false}};
}

// A small form: warehouse + fields; the change is written to the chosen warehouse.
function formDialog(title,fields,submit,c,done,setup){
  const m=modal(title);
  m.body.innerHTML=`<form class="form-grid">${fields}<p class="cloud-error" data-error role="alert"></p><div class="modal-actions"><button type="button" class="btn outline" data-close>Huỷ</button><button class="btn primary">Lưu chứng từ</button></div></form>`;
  m.body.querySelectorAll('select[name="customerKey"]').forEach(s=>c.enhanceSelect?.(s,'customer'));
  m.body.querySelector('[data-close]').onclick=m.close;
  const form=m.body.querySelector('form');setup?.(form);
  form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('.btn.primary');if(b.disabled)return;b.disabled=true;const v=Object.fromEntries(new FormData(form));
    try{await c.updateSpace(v.space,next=>v.space===COMMON?tagNew(next,v.kho,()=>submit(next,v)):submit(next,v));debtChanged();m.close();c.render();c.toast('Đã lưu chứng từ');done?.()}
    catch(err){form.querySelector('[data-error]').textContent=err.message}finally{b.disabled=false}};
}
// Phiếu lưu ở sổ chung (ẩn), tính vào kho chọn (kho-tag.js).
const commonField=(spaces,c)=>`<input type="hidden" name="space" value="${esc(commonSpaceId(spaces,c))}">${commonSpaceId(spaces,c)===COMMON?khoField():''}`;

// Điều chỉnh công nợ NCC: cùng bố cục với điều chỉnh công nợ khách (loại, thời gian, kho, số tiền, lý do).
function adjustForm(name,c,spaces,done){
  const key=fold(name),owed=totalSupplierOwed(spaces,key);
  formDialog('Điều chỉnh công nợ · '+name,
    `<label class="adj-kind full-row">Loại điều chỉnh<select name="increase"><option value="1">Tăng nợ phải trả</option><option value="">Giảm nợ phải trả</option></select></label><p class="muted full-row">Tổng nợ phải trả hiện tại (mọi kho): <b>${fmt(owed)} ₫</b>. Phiếu lưu ở sổ chung, cộng / trừ vào nợ phải trả nhà cung cấp và tính vào kho chọn bên dưới.</p>${commonField(spaces,c)}${timeField()}<label>Số tiền (₫)<input name="amount" inputmode="numeric" data-money placeholder="Ví dụ: 600.000" required></label><label class="full-row">Lý do<input name="reason" required placeholder="VD: Khớp số với nhà cung cấp"></label>`,
    (next,v)=>{const {date,at}=readTime(v.at);prepareCommon(next);postSupplierAdjustment(next,{name,date,at,amount:money(v.amount),increase:!!v.increase,reason:v.reason},c.id('cn'))},c,done);
}

function discountForm(name,c,spaces,done){
  formDialog('Chiết khấu thanh toán · '+name,
    `<p class="muted full-row">Nhà cung cấp chiết khấu cho mình: giảm nợ phải trả, không chi tiền.</p>${commonField(spaces,c)}<label>Ngày<input name="date" type="date" value="${today()}" required></label><label>Số tiền chiết khấu (₫)<input name="amount" inputmode="numeric" data-money required></label><label>Ghi chú<input name="reason" value="Chiết khấu thanh toán"></label>`,
    (next,v)=>{prepareCommon(next);postSupplierDiscount(next,{name,date:v.date,amount:money(v.amount),reason:v.reason},c.id('ckn'))},c,done);
}

function payForm(name,c,spaces,done){
  // Cùng mẫu "Khách hàng thanh toán": nhiều dòng, mỗi dòng một phiếu chi (multi-payment.js).
  if(commonSpaceId(spaces,c)===COMMON)return openSupplierPayment(name,totalSupplierOwed(spaces,fold(name)),c,spaces,done);
  formDialog('Thanh toán cho '+name,
    `${commonField(spaces,c)}<label>Ngày<input name="date" type="date" value="${today()}" required></label><label>Số tiền (₫)<input name="amount" inputmode="numeric" data-money required></label><label>Quỹ chi tiền<select name="accountId" required>${commonAccounts(spaces,c).map(a=>`<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select></label><label>Ghi chú<input name="note"></label>`,
    (next,v)=>{const amount=money(v.amount);if(!amount)throw Error('Nhập số tiền lớn hơn 0.');prepareCommon(next);postVoucher(next,{kind:'payment',date:v.date,accountId:v.accountId,reason:'supplier',party:name,amount,note:v.note||''},c.id)},c,done);
}

function offsetForm(key,name,c,spaces,done){
  const owed=totalSupplierOwed(spaces,key);
  if(owed<=0)return c.toast(`${name} không còn nợ phải trả để bù trừ.`);
  const f=personKey(name),list=sharedCustomers(spaces).filter(x=>x.debt>0).sort((a,b)=>(personKey(b.name)===f)-(personKey(a.name)===f)||a.name.localeCompare(b.name,'vi'));
  if(!list.length)return c.toast('Không có khách hàng nào còn nợ để bù trừ.');
  formDialog('Bù trừ với khách hàng · '+name,
    `<p class="muted full-row">Tổng NCC còn nợ (mọi kho): <b>${fmt(owed)} ₫</b>. Chọn khách cũng là khách của mình; số tiền bù trừ giảm đồng thời tổng nợ NCC và tổng nợ của khách.</p>${commonField(spaces,c)}<label>Khách hàng<select name="customerKey" required>${list.map(x=>`<option value="${esc(x.key)}">${esc(x.code)} · ${esc(x.name)} — nợ ${fmt(x.debt)} ₫${fold(x.name)===f?' (trùng tên)':''}</option>`).join('')}</select></label><label>Ngày<input name="date" type="date" value="${today()}" required></label><label>Số tiền bù trừ (₫)<input name="amount" inputmode="numeric" data-money required></label><label>Ghi chú<input name="note"></label>`,
    (next,v)=>{prepareCommon(next);const cu=ensureCustomer(next,v.customerKey,spaces);postSupplierOffset(next,{name,customerId:cu.id,date:v.date,amount:money(v.amount),note:v.note||''},c.id('bt'),{owed,due:totalCustomerDebt(spaces,v.customerKey)})},c,done);
}
