// Công nợ tổng hợp: every warehouse's customer debt side by side (customers are shared, so
// one row per customer), like "Sổ quỹ tổng hợp". Plus the one-time merge of customer lists.
import {modal,DEBT_TYPES,debtTypeLabel,ledgerDocIndex,ledgerTime,monthRange} from './compact-ui.js';
import {monthSelect,monthPick,monthOf} from './month-select.js';
import {esc} from './workspace-redesign.js';
import {planMerge,upsertShared,gidOf,ORDER} from './customer-sync.js';
import {postVoucher} from './cashbook.js';
import {postDebtAdjustment,moneyInput} from './commerce-actions.js';
import {recordPopup} from './document-view.js';
import {cashActions} from './cash-cancel.js';
import {openMultiPayment} from './multi-payment.js'; // TẠM THỜI
import {docActions,remoteEdit} from './doc-cancel.js';
import {debtChanged} from './all-spaces.js';
import {COMMON,DEFAULT_KHO,KHO_IDS,KHO_LABEL,khoOf,khoName,khoField,tagNew,cleanKho} from './kho-tag.js';
import {adjustActions,timeField,readTime,vnLocal} from './debt-adjust-edit.js';
import {anchorForm,bindAnchorForm,ANCHOR_LABEL} from './debt-anchor.js';
import {supplierAllRows,fold,personKey} from './supplier-debt.js';
import {commonSpaceId,commonSpaceName,commonAccounts,prepareCommon,ensureCustomer,totalCustomerDebt,planMoveToCommon,putInCommon,takeOutOf} from './common-book.js';

const NF_VN=new Intl.NumberFormat('vi-VN'),fmt=n=>NF_VN.format(Math.round(Number(n||0)));
const dmy=d=>d?d.slice(8,10)+'/'+d.slice(5,7)+'/'+d.slice(0,4):'';
export const ICON={
  swap:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h13l-3-3M20 16H7l3 3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  xls:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h9l4 4v14H6z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M9.5 11l5 6m0-6l-5 6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  pay:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M15 8.5c-.6-.9-1.7-1.4-3-1.4-1.8 0-3 .9-3 2.2 0 3 6 1.6 6 4.6 0 1.3-1.3 2.3-3 2.3-1.4 0-2.6-.6-3.2-1.6M12 5.5v13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  edit:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
  calc:'<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 7h8M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 15.5h.01M12 15.5h.01M15.5 15.5h.01M8.5 19h.01M12 19h.01M15.5 19h.01" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>'};
const short=name=>{const t=String(name||'').replace(/^Kho\s+/i,'');return t.charAt(0).toUpperCase()+t.slice(1)};

// spaces: [{id,name,data}] → customers keyed by shared key with per-warehouse figures.
// Sổ chung (kho "soquy", ẩn) không là một cột: mỗi phiếu của nó tính vào kho ghi trên phiếu (kho-tag.js).
// only: chỉ lấy số của một kho (báo cáo theo kho).
export function consolidateDebt(spaces,from,to,only=''){
  const rows=new Map(),entries=[];
  const order=sp=>(ORDER.indexOf(sp.id)+1||9);
  const list=spaces.filter(s=>s.id!==COMMON).sort((a,b)=>order(a)-order(b));
  const names=new Map(spaces.map(s=>[s.id,s.name]));
  for(const sp of [...spaces].sort((a,b)=>order(a)-order(b))){
    const s=sp.data||{},common=sp.id===COMMON,byId=new Map((s.customers||[]).map(c=>[c.id,c])),docs=ledgerDocIndex(s),sup=common?new Map((s.supplierEntries||[]).map(e=>[e.id,e])):null;
    const row=c=>{const k=gidOf(c);let r=rows.get(k);if(!r){r={key:k,code:c.code,name:c.name,phone:c.phone||'',per:{},opening:0,increase:0,decrease:0,closing:0,count:0};rows.set(k,r)}return r};
    const bucket=(r,kid,c)=>r.per[kid]??={opening:0,increase:0,decrease:0,closing:0,...(common?{}:{customerId:c.id})};
    for(const c of s.customers||[]){const r=row(c);bucket(r,common?DEFAULT_KHO:sp.id,c).opening+=Number(c.openingDebt||0)}
    for(const l of s.ledger||[]){
      const c=byId.get(l.customerId);if(!c)continue;const r=row(c),kid=common?khoOf(docs.get(l.orderId)||sup.get(l.orderId),COMMON):sp.id,p=bucket(r,kid,c),a=Number(l.amount||0);
      if(l.date<from)p.opening+=a;else if(l.date<=to){if(!only||kid===only)r.count++;if(a>0)p.increase+=a;else p.decrease-=a;entries.push({l,space:sp.id,spaceName:names.get(kid)||khoName(kid),kho:kid,key:r.key,t:ledgerTime(l,docs)})}
    }
  }
  for(const r of rows.values()){for(const p of Object.values(r.per)){p.closing=p.opening+p.increase-p.decrease}
    for(const [kid,p] of Object.entries(r.per))if(!only||kid===only)for(const k of ['opening','increase','decrease','closing'])r[k]+=p[k];}
  // Một phiếu "Điều chỉnh công nợ đầu kỳ" có phần bù ở mỗi kho: hiện thành một dòng (mở phiếu ở sổ chung).
  const merged=new Map(),shown=[];
  for(const e of entries){const id=e.l.anchorId;if(!id){shown.push(e);continue}
    let x=merged.get(e.key+'|'+id);if(!x){x={...e,l:{...e.l,amount:0}};merged.set(e.key+'|'+id,x);shown.push(x)}
    x.l.amount+=Number(e.l.amount||0);if(e.l.holder){x.space=e.space;x.spaceName=e.spaceName;x.l.orderId=e.l.orderId;x.t=e.t}}
  return {spaces:list,rows:[...rows.values()].sort((a,b)=>String(a.code).localeCompare(String(b.code),'vi',{numeric:true})),entries:shown};
}

export async function openConsolidatedDebt(c,focusKey='',initial=null){
  const m=modal('Công nợ tổng hợp · tất cả kho');m.root.querySelector('.commerce-dialog').classList.add('cash-all-dialog','debt-all-dialog');
  const title=m.root.querySelector('h2');
  // Nút sửa thông tin khách cạnh tên khách (chỉ khi xem một khách, tài khoản được sửa).
  const editBtn=document.createElement('button');editBtn.type='button';editBtn.className='btn outline mini cust-edit-btn';editBtn.textContent='✎ Sửa thông tin';editBtn.hidden=true;title.after(editBtn);
  editBtn.onclick=()=>openCustomerInfo(c,spaces,focus,load);
  let from=initial?.from||c.now().slice(0,8)+'01',to=initial?.to||c.now(),spaces=null,focus=focusKey,kho='',kind='all',term='',onlyActive=true,dir=-1;
  const load=async()=>{m.body.innerHTML='<p>Đang tải số liệu các kho…</p>';try{spaces=await c.loadAllSpaces()}catch(e){m.body.innerHTML=`<p class="cloud-error">Không tải được số liệu các kho: ${esc(e.message)}</p>`;return}draw()};
  // Thanh lọc treo trên cùng khi cuộn: kỳ, loại chứng từ (khi xem một khách), Xuất Excel ở góc phải.
  const period=(kindSel=false)=>`<div class="filters debt-sticky-bar"><label class="inline-field">Tháng ${monthSelect('data-all-month',from,to)}</label><label class="inline-field">Từ <input type="date" data-all-from value="${from}"></label><label class="inline-field">Đến <input type="date" data-all-to value="${to}"></label>${kindSel?`<label class="inline-field">Loại chứng từ <select data-all-kind><option value="all">Tất cả</option>${Object.values(DEBT_TYPES).map(k=>`<option ${k===kind?'selected':''}>${k}</option>`).join('')}</select></label>`:''}<button class="btn primary" data-all-apply>Xem</button><button class="btn outline debt-export-btn" data-all-export>Xuất Excel</button></div>`;
  const cards=r=>`<div class="overview-cards">${[['Nợ đầu kỳ',r.opening],['Tăng trong kỳ',r.increase],['Giảm trong kỳ',r.decrease],['Nợ cuối kỳ',r.closing]].map(([l,n])=>`<article><span>${l}</span><strong>${fmt(n)} ₫</strong></article>`).join('')}</div>`;

  // One customer: figures of every warehouse, actions (each asks which warehouse), documents.
  // Thanh trên cùng khi xem một khách (treo khi cuộn): dòng 1 lọc kho + cụm 4 nút; dòng 2 kỳ và loại chứng từ.
  const singleBar=write=>`<div class="debt-sticky-bar debt-bar2">
    <div class="debt-bar-row"><div class="seg debt-kho-seg" role="group" aria-label="Lọc kho">${[['','Tất cả kho'],...KHO_IDS.map(k=>[k,short(KHO_LABEL[k])])].map(([k,t])=>`<button type="button" class="${kho===k?'on':''}" data-all-kho="${k}">${esc(t)}</button>`).join('')}</div>
      <div class="debt-act-cluster">${write?`<button class="btn primary" data-all-act="payment">${ICON.pay}Thanh toán</button><button class="btn outline" data-all-act="adjust">${ICON.edit}Điều chỉnh</button><button class="btn outline" data-all-act="discount">${ICON.calc}Chiết khấu</button>`:''}<button class="btn outline" data-all-export>${ICON.xls}Xuất Excel</button></div></div>
    <div class="debt-bar-row filters-row"><label class="inline-field">Tháng ${monthSelect('data-all-month',from,to)}</label><label class="inline-field">Từ <input type="date" data-all-from value="${from}"></label><label class="inline-field">Đến <input type="date" data-all-to value="${to}"></label><label class="inline-field">Loại chứng từ <select data-all-kind><option value="all">Tất cả</option>${Object.values(DEBT_TYPES).map(k=>`<option ${k===kind?'selected':''}>${k}</option>`).join('')}</select></label><button class="btn primary" data-all-apply>Xem</button></div></div>`;
  const single=(list,rows,entries)=>{
    const fr=rows.find(r=>r.key===focus);
    if(!fr)return `<p>Không tìm thấy khách hàng.</p><button type="button" class="btn outline" data-all-back>← Tất cả khách</button>`;
    title.textContent=`Công nợ · ${fr.name} (${kho?KHO_LABEL[kho]:'tất cả kho'})`;editBtn.hidden=!!c.readonly||!c.updateSpace;
    const mine=entries.filter(e=>e.key===focus&&(!kho||e.kho===kho)).sort((a,b)=>a.l.date.localeCompare(b.l.date)||a.t.ms-b.t.ms);let run=fr.opening;mine.forEach(e=>{run+=Number(e.l.amount);e.balance=run});
    const view=mine.filter(e=>kind==='all'||debtTypeLabel(e.l)===kind);if(dir<0)view.reverse();
    const opening=`<tr class="debt-opening"><td colspan="6">Nợ đầu kỳ (${dmy(from)})</td><td class="money">${fmt(fr.opening)}</td></tr>`;
    const write=!c.readonly;
    return `${singleBar(write)}
    ${(()=>{const sup=supplierAllRows(spaces).find(x=>personKey(x.name)===personKey(fr.name));return sup?`<p class="dual-note">Khách này cũng là nhà cung cấp <b>${esc(sup.name)}</b>: mình còn phải trả <b>${fmt(sup.closing)} ₫</b>. Bù trừ được tối đa <b>${fmt(Math.max(0,Math.min(sup.closing,totalCustomerDebt(spaces,focus))))} ₫</b>. <button type="button" class="link-btn" data-all-supplier="${esc(sup.key)}">Mở công nợ NCC để bù trừ →</button></p>`:''})()}
    ${cards(fr)}
    ${kho?'':`<div class="commerce-table"><table class="data-table debt-space-table"><thead><tr><th>Kho</th><th class="money">Nợ đầu kỳ</th><th class="money">Tăng</th><th class="money">Giảm</th><th class="money">Nợ cuối kỳ</th></tr></thead><tbody>${list.map(s=>{const p=fr.per[s.id];return p?`<tr><td>${esc(s.name)}</td><td class="money">${fmt(p.opening)}</td><td class="money">${fmt(p.increase)}</td><td class="money">${fmt(p.decrease)}</td><td class="money ${p.closing>0?'debt':''}"><b>${fmt(p.closing)}</b></td></tr>`:`<tr><td>${esc(s.name)}</td><td colspan="4" class="muted">Chưa có khách này</td></tr>`}).join('')}</tbody></table></div>`}
    <p class="muted debt-doc-hint">Bấm số chứng từ để xem đầy đủ${write?' và sửa':''}.</p>
    <div class="commerce-table"><table class="data-table debt-table" id="debt-all-detail"><thead><tr><th><button type="button" class="th-sort" data-all-sort>Thời gian ${dir<0?'▼':'▲'}</button></th><th>Kho</th><th>Chứng từ</th><th>Loại chứng từ</th><th class="money">Tăng nợ</th><th class="money">Giảm nợ</th><th class="money">Dư nợ${kho?'':' (tổng)'}</th></tr></thead><tbody>
    ${dir>0?opening:''}${view.map(e=>`<tr><td>${esc(e.t.text)}</td><td>${esc(short(e.spaceName))}</td><td><button type="button" class="link-btn" data-all-doc="${esc(e.space)}|${esc(e.l.orderId)}">${esc(e.l.orderNo)}</button></td><td title="${esc(e.l.description||'')}">${esc(debtTypeLabel(e.l))}${e.l.type==='debt_transfer'?`<small>${esc(e.l.description||'')}</small>`:''}</td><td class="money">${e.l.amount>0?fmt(e.l.amount):'—'}</td><td class="money">${e.l.amount<0?fmt(-e.l.amount):'—'}</td><td class="money">${fmt(e.balance)}</td></tr>`).join('')||'<tr><td colspan="7">Không có chứng từ trong khoảng ngày này.</td></tr>'}${dir<0?opening:''}</tbody></table></div>`;
  };

  // Every customer: one row each, per-warehouse closing and totals.
  const all=(list,rows)=>{
    title.textContent='Công nợ tổng hợp · tất cả kho';editBtn.hidden=true;
    const sum=k=>rows.reduce((n,r)=>n+r[k],0);
    const t=term.toLocaleLowerCase('vi'),shown=rows.filter(r=>(!onlyActive||r.count||Math.abs(r.opening)>0.5)&&(!t||`${r.code} ${r.name} ${r.phone}`.toLocaleLowerCase('vi').includes(t)));
    return `${period()}<p class="cash-all-note">Gộp ${list.length} kho: ${list.map(s=>esc(s.name)).join(', ')}. Khách hàng dùng chung mọi kho; công nợ của từng kho được cộng lại. Bấm tên khách để xem chi tiết, thu tiền hoặc điều chỉnh.</p>
    ${cards({opening:sum('opening'),increase:sum('increase'),decrease:sum('decrease'),closing:sum('closing')})}
    <div class="filters"><input type="search" data-all-search placeholder="Tìm mã, tên, điện thoại…" value="${esc(term)}"><label class="inline-field"><input type="checkbox" data-all-active ${onlyActive?'checked':''}> Chỉ khách có nợ / phát sinh</label><span class="muted">${fmt(shown.length)} khách</span></div>
    <h3>Theo khách hàng</h3><div class="commerce-table"><table class="data-table cash-all-table" id="debt-all-summary"><thead><tr><th>Mã</th><th>Khách hàng</th><th class="money">Nợ đầu kỳ</th><th class="money">Tăng</th><th class="money">Giảm</th><th class="money">Nợ cuối kỳ</th>${list.map(s=>`<th class="money">${esc(short(s.name))}<small>cuối kỳ</small></th>`).join('')}</tr></thead><tbody>
    ${shown.slice(0,1000).map(r=>`<tr><td>${esc(r.code)}</td><td><button type="button" class="link-btn" data-all-focus="${esc(r.key)}">${esc(r.name)}</button></td><td class="money">${fmt(r.opening)}</td><td class="money">${fmt(r.increase)}</td><td class="money">${fmt(r.decrease)}</td><td class="money ${r.closing>0?'debt':''}"><strong>${fmt(r.closing)}</strong></td>${list.map(s=>`<td class="money">${r.per[s.id]?fmt(r.per[s.id].closing):'—'}</td>`).join('')}</tr>`).join('')||`<tr><td colspan="${6+list.length}">Không có khách nào.</td></tr>`}
    <tr class="product-total-row"><td colspan="2"><b>Tổng</b></td><td class="money"><b>${fmt(shown.reduce((n,r)=>n+r.opening,0))}</b></td><td class="money"><b>${fmt(shown.reduce((n,r)=>n+r.increase,0))}</b></td><td class="money"><b>${fmt(shown.reduce((n,r)=>n+r.decrease,0))}</b></td><td class="money"><b>${fmt(shown.reduce((n,r)=>n+r.closing,0))}</b></td>${list.map(s=>`<td class="money"><b>${fmt(shown.reduce((n,r)=>n+(r.per[s.id]?.closing||0),0))}</b></td>`).join('')}</tr></tbody></table></div>
    ${shown.length>1000?'<p class="muted">Đang hiện 1.000 khách đầu; tìm kiếm để thu hẹp.</p>':''}`;
  };

  const draw=()=>{
    const {spaces:list,rows,entries}=consolidateDebt(spaces,from,to,focus?kho:'');
    m.body.innerHTML=focus?single(list,rows,entries):all(list,rows);
    const q=s=>m.body.querySelector(s);
    q('[data-all-month]').onchange=e=>{if(!e.target.value)return;[from,to]=monthPick(e.target.value);draw()};
    q('[data-all-apply]').onclick=()=>{const f=q('[data-all-from]').value,t2=q('[data-all-to]').value;if(!f||!t2||f>t2)return c.toast('Khoảng ngày không hợp lệ');from=f;to=t2;draw()};
    q('[data-all-search]')?.addEventListener('keydown',e=>{if(e.key==='Enter'){term=e.target.value.trim();draw()}});
    q('[data-all-search]')?.addEventListener('change',e=>{term=e.target.value.trim();draw()});
    q('[data-all-active]')?.addEventListener('change',e=>{onlyActive=e.target.checked;draw()});
    m.body.querySelectorAll('[data-all-focus]').forEach(b=>b.onclick=()=>{focus=b.dataset.allFocus;kind='all';draw();m.body.scrollTop=0});
    m.body.querySelectorAll('[data-all-kho]').forEach(b=>b.onclick=()=>{kho=b.dataset.allKho;draw()});
    m.body.querySelectorAll('[data-all-back]').forEach(b=>b.onclick=()=>{focus='';draw()});
    q('[data-all-opening]')?.addEventListener('click',()=>openOpeningEdit(focus,c,spaces,load));
    q('[data-all-supplier]')?.addEventListener('click',e=>import('./supplier-ui.js').then(x=>x.openSupplierDebt(e.target.dataset.allSupplier,c)));
    q('[data-all-history]')?.addEventListener('click',()=>{const cu=c.getState().customers.find(x=>gidOf(x)===focus);if(cu)c.customerHistory(cu);else c.toast('Kho đang mở chưa có khách này.')});
    m.body.querySelectorAll('[data-all-act]').forEach(b=>b.onclick=()=>debtActionAll(b.dataset.allAct,focus,c,spaces,load));
    m.body.querySelectorAll('[data-all-doc]').forEach(b=>b.onclick=()=>{const [sid,id]=b.dataset.allDoc.split('|'),own=sid===c.scope,data=own?c.getState():spaces.find(s=>s.id===sid)?.data;if(data)recordPopup(data,id,{...(own?c:{readonly:c.readonly,...remoteEdit(c,sid)}),...docActions(c,sid,load),...adjustActions(c,sid,load),...cashActions(c,sid,load),...(c.readonly?{}:{editSupplier:e=>import('./supplier-ui.js').then(x=>x.openSupplierEdit(c,sid,e,load))})})});
    q('[data-all-kind]')?.addEventListener('change',e=>{kind=e.target.value;draw()});
    q('[data-all-sort]')?.addEventListener('click',()=>{dir=-dir;draw()});
    q('[data-all-export]').onclick=()=>{if(!window.XLSX)return c.toast('Chưa tải được bộ xuất Excel');const book=window.XLSX.utils.book_new();const sum=q('#debt-all-summary'),det=q('#debt-all-detail');if(sum)window.XLSX.utils.book_append_sheet(book,window.XLSX.utils.table_to_sheet(sum),'Tong hop');if(det)window.XLSX.utils.book_append_sheet(book,window.XLSX.utils.table_to_sheet(det),'Chi tiet');window.XLSX.writeFile(book,`Cong-no-${focus?'khach':'tong-hop'}-${from}-${to}.xlsx`)};
  };
  await load();
}

// Sửa tên, điện thoại, địa chỉ của khách: khách dùng chung mọi kho nên ghi vào mọi kho có khách này.
export function openCustomerInfo(c,spaces,key,done){
  if(c.readonly)return;
  const copies=spaces.flatMap(sp=>(sp.data?.customers||[]).filter(x=>gidOf(x)===key).map(x=>({sp,x}))),cu=copies[0]?.x;
  if(!cu)return c.toast('Không tìm thấy khách hàng.');
  const m=modal('Sửa thông tin khách hàng · '+(cu.code||''));
  m.body.innerHTML=`<form><div class="form-grid"><label>Mã khách hàng<input value="${esc(cu.code||'')}" disabled></label><label>Tên khách hàng<input name="name" required value="${esc(cu.name||'')}"></label>
    <label>Điện thoại<input name="phone" inputmode="tel" value="${esc(cu.phone||'')}"></label><label>Địa chỉ<input name="address" value="${esc(cu.address||'')}"></label></div>
    <p class="muted">Khách dùng chung các kho: thông tin được sửa ở ${copies.length} nơi (${[...new Set(copies.map(y=>esc(y.sp.name||y.sp.id)))].join(', ')}). Công nợ và chứng từ không đổi.</p>
    <p class="cloud-error" data-error role="alert"></p><div class="modal-actions"><button type="button" class="btn outline" data-close>Huỷ</button><button class="btn primary" type="submit">Lưu thông tin</button></div></form>`;
  const form=m.body.querySelector('form');m.body.querySelector('[data-close]').onclick=m.close;form.elements.name.focus();
  form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('[type="submit"]');if(b.disabled)return;b.disabled=true;
    try{const d=Object.fromEntries(new FormData(form)),name=String(d.name||'').trim().replace(/\s+/g,' '),phone=String(d.phone||'').trim(),address=String(d.address||'').trim();
      if(!name)throw Error('Nhập tên khách hàng.');
      const clash=spaces.flatMap(sp=>sp.data?.customers||[]).find(x=>gidOf(x)!==key&&personKey(x.name)===personKey(name));if(clash)throw Error(`Tên "${name}" trùng với khách ${clash.code||''} ${clash.name}.`);
      for(const sid of [...new Set(copies.map(y=>y.sp.id))])await c.updateSpace(sid,next=>{for(const x of next.customers||[])if(gidOf(x)===key)Object.assign(x,{name,phone,address})});
      debtChanged();m.close();c.render?.();c.toast?.('Đã sửa thông tin khách '+name);done?.();
    }catch(err){form.querySelector('[data-error]').textContent=err.message}finally{b.disabled=false}};
}

// Thu tiền / điều chỉnh / chiết khấu cho một khách: tính trên tổng công nợ, ghi vào sổ chung
// (Sổ quỹ), không chọn kho.
function debtActionAll(type,key,c,spaces,done){
  if(c.readonly)return;
  if(type==='payment')return openMultiPayment(key,c,spaces,done); // TẠM THỜI: thanh toán nhiều dòng (multi-payment.js)
  const target=commonSpaceId(spaces,c),targetName=commonSpaceName(spaces,c),total=totalCustomerDebt(spaces,key);
  const titleText=type==='payment'?'Khách hàng thanh toán':type==='discount'?'Chiết khấu thanh toán':'Điều chỉnh công nợ';
  const m=modal(titleText);
  // Điều chỉnh: mặc định "Điều chỉnh công nợ đầu kỳ" (chốt nợ tại một thời điểm, debt-anchor.js).
  const kindRow=k=>type==='adjust'?`<label class="adj-kind">Loại điều chỉnh<select data-adj-kind>${[['opening',ANCHOR_LABEL],['increase','Tăng công nợ'],['decrease','Giảm công nợ']].map(([v,t])=>`<option value="${v}" ${v===k?'selected':''}>${t}</option>`).join('')}</select></label>`:'';
  const show=k=>{
    if(k==='opening'){m.body.innerHTML=kindRow(k)+`<p class="muted">Tổng nợ hiện tại (mọi kho): <b>${fmt(total)} ₫</b>. Chốt nợ của khách tại thời điểm áp dụng; chứng từ trước thời điểm đó sửa về sau không làm đổi số đã chốt.</p>`+anchorForm({at:vnLocal(),target:'',reason:'',label:'Lưu chứng từ'});bindAnchorForm(m,c,spaces,key,'',done)}
    else plain(k);
    const sel=m.body.querySelector('[data-adj-kind]');if(sel)sel.onchange=()=>show(sel.value);
  };
  const plain=k=>{
  m.body.innerHTML=kindRow(k)+`<form><p class="muted">Tổng nợ hiện tại (mọi kho): <b>${fmt(total)} ₫</b>. Phiếu lưu ở sổ chung, trừ vào tổng nợ của khách và tính vào kho chọn bên dưới.</p><div class="form-grid">${timeField()}${khoField()}<label>Số tiền (₫)<input name="amount" inputmode="numeric" data-money placeholder="Ví dụ: 600.000" required></label>${type==='payment'?`<label>Quỹ nhận tiền<select name="accountId" required>${commonAccounts(spaces,c).map(a=>`<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select></label>`:type==='adjust'?`<input type="hidden" name="kind" value="${k}">`:''}<label>Lý do / Diễn giải<input name="reason" required value="${type==='payment'?'Khách hàng thanh toán':type==='discount'?'Chiết khấu thanh toán':''}"></label></div><p data-error class="cloud-error" role="alert"></p><div class="modal-actions"><button type="button" class="btn outline" data-close>Huỷ</button><button class="btn primary" type="submit">Lưu chứng từ</button></div></form>`;
  const form=m.body.querySelector('form');
  m.body.querySelector('[data-close]').onclick=m.close;
  form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('[type="submit"]');if(b.disabled)return;b.disabled=true;
    try{
      const v=Object.fromEntries(new FormData(form)),amount=moneyInput(v.amount),{date,at}=readTime(v.at);v.date=date;
      await c.updateSpace(target,next=>tagNew(next,v.kho,()=>{
        prepareCommon(next);const cu=ensureCustomer(next,key,spaces);
        if(type==='payment')postVoucher(next,{kind:'receipt',date:v.date,accountId:v.accountId,reason:'customer',customerId:cu.id,amount,note:v.reason},c.id).soldAt=at;
        else postDebtAdjustment(next,{customerId:cu.id,date:v.date,at,amount,kind:type==='discount'?'discount':v.kind,reason:v.reason},c.id('debt'));
      }));
      debtChanged();m.close();c.render();c.toast('Đã lưu chứng từ và cập nhật công nợ');done?.();
    }catch(err){form.querySelector('[data-error]').textContent=err.message}finally{b.disabled=false}};
  };
  show(type==='adjust'?'opening':'');
}

export async function openCustomerMerge(c){
  const m=modal('Dùng chung danh sách khách hàng');m.body.innerHTML='<p>Đang tải khách hàng các kho…</p>';
  let spaces;try{spaces=(await c.loadAllSpaces()).filter(s=>ORDER.includes(s.id))}catch(e){m.body.innerHTML=`<p class="cloud-error">${esc(e.message)}</p>`;return}
  const plan=planMerge(spaces),renamed=plan.moves.filter(x=>!x.merged),merged=plan.moves.filter(x=>x.merged);
  m.body.innerHTML=`<p>Sau khi gộp, mọi kho có cùng một danh sách <b>${fmt(plan.master.length)}</b> khách hàng (cùng mã, tên, điện thoại, địa chỉ). Hàng hoá vẫn riêng từng kho. Công nợ vẫn tính theo từng kho và xem tổng ở "Công nợ tổng hợp". Từ nay thêm / sửa khách ở một kho sẽ tự chép sang các kho khác.</p>
  <table class="data-table"><thead><tr><th>Kho</th><th class="money">Khách hiện có</th><th class="money">Sẽ thêm</th></tr></thead><tbody>${spaces.map(s=>`<tr><td>${esc(s.name)}</td><td class="money">${fmt(plan.perSpace[s.id].total)}</td><td class="money">${fmt(plan.perSpace[s.id].added)}</td></tr>`).join('')}</tbody></table>
  <p>Khách trùng tên giữa các kho được coi là <b>một khách</b> (${fmt(merged.length)} trường hợp)${merged.length?': '+merged.slice(0,30).map(x=>`${esc(x.name)} (${esc(x.space)} ${esc(x.from)} → ${esc(x.to)})`).join(', ')+(merged.length>30?'…':''):''}.</p>
  ${renamed.length?`<p class="import-warn">${fmt(renamed.length)} khách đổi mã vì mã cũ đã dùng cho khách khác: ${renamed.slice(0,30).map(x=>`${esc(x.name)} (${esc(x.space)} ${esc(x.from||'—')} → ${esc(x.to)})`).join(', ')}${renamed.length>30?'…':''}</p>`:''}
  <p class="cloud-error" data-error></p><div class="modal-actions"><button class="btn outline" data-close>Đóng</button><button class="btn primary" data-go>Gộp danh sách khách hàng</button></div>`;
  m.body.querySelector('[data-close]').onclick=m.close;
  m.body.querySelector('[data-go]').onclick=async e=>{e.target.disabled=true;e.target.textContent='Đang gộp…';const done=[];
    try{for(const s of spaces){const {result}=await c.updateSpace(s.id,next=>{next.sharedCustomers=true;return upsertShared(next,plan.master,{matchByName:true})});done.push(`${s.name}: thêm ${fmt(result.added)}, cập nhật ${fmt(result.updated)}`)}
      m.body.innerHTML=`<div class="import-report"><h3>Đã dùng chung danh sách khách hàng</h3>${done.map(x=>`<p>${esc(x)}</p>`).join('')}</div><div class="modal-actions"><button class="btn primary" data-close>Xong</button></div>`;m.body.querySelector('[data-close]').onclick=m.close;c.render();}
    catch(err){m.body.querySelector('[data-error]').textContent='Lỗi: '+err.message+(done.length?' (đã xong: '+done.join('; ')+'). Bấm lại để làm tiếp.':'');e.target.disabled=false;e.target.textContent='Thử lại'}};
}

// Sửa nợ đầu kỳ của một khách: nhập một số tổng; phần chênh so với đầu kỳ đã có ở các kho
// được ghi vào sổ chung (các kho chỉ để xem).
export function openOpeningEdit(key,c,spaces,done){
  const target=commonSpaceId(spaces,c);
  const rows=spaces.map(sp=>({sp,cu:(sp.data?.customers||[]).find(x=>gidOf(x)===key)||null}));
  const name=rows.find(r=>r.cu)?.cu.name||'';
  const others=rows.filter(r=>r.sp.id!==target&&r.cu&&Number(r.cu.openingDebt||0));
  const otherSum=others.reduce((n,r)=>n+Number(r.cu.openingDebt||0),0);
  const common=Number(rows.find(r=>r.sp.id===target)?.cu?.openingDebt||0),total=otherSum+common;
  const m=modal('Sửa nợ đầu kỳ · '+name);
  m.body.innerHTML=`<form><div class="form-grid"><label>Tổng nợ đầu kỳ (₫)<input name="total" inputmode="numeric" data-money="signed" value="${fmt(total)}" required><small>Số âm nghĩa là khách đã trả dư.</small></label></div>
  ${others.length?`<p class="muted">Gồm đầu kỳ đã nhập theo kho trước đây: ${others.map(r=>`${esc(r.sp.name)} ${fmt(r.cu.openingDebt)} ₫`).join(' · ')}. Phần chênh được ghi vào sổ chung ${esc(commonSpaceName(spaces,c))}.</p>`:''}
  <p class="cloud-error" data-error role="alert"></p><div class="modal-actions"><button type="button" class="btn outline" data-close>Huỷ</button><button class="btn primary">Lưu nợ đầu kỳ</button></div></form>`;
  m.body.querySelector('[data-close]').onclick=m.close;
  const form=m.body.querySelector('form');
  form.onsubmit=async e=>{e.preventDefault();
    try{
      const text=String(form.elements.total.value).trim(),value=Math.round(Number(text.replace(/[.\s₫đ]/g,'')));
      if(!text||!Number.isSafeInteger(value)||/[^\d.\s₫đ-]/.test(text))throw Error('Nợ đầu kỳ phải là số nguyên đồng.');
      if(value===total)return m.close();
      await c.updateSpace(target,next=>{prepareCommon(next);ensureCustomer(next,key,spaces).openingDebt=value-otherSum});
      debtChanged();m.close();c.render();c.toast('Đã lưu nợ đầu kỳ');done?.();
    }catch(err){form.querySelector('[data-error]').textContent=err.message}};
}

// "Chuyển phiếu công nợ về sổ chung": thu tiền khách / điều chỉnh / chiết khấu đang ở kho hàng.
export async function openMoveToCommon(c,done){
  const m=modal('Chuyển phiếu công nợ về sổ chung');m.body.innerHTML='<p>Đang tải số liệu các kho…</p>';
  let spaces;try{spaces=await c.loadAllSpaces()}catch(e){m.body.innerHTML=`<p class="cloud-error">${esc(e.message)}</p>`;return}
  const {target,items}=planMoveToCommon(spaces,c),targetName=commonSpaceName(spaces,c);
  if(!items.length){m.body.innerHTML=`<p>Không có phiếu nào cần chuyển: mọi phiếu thu tiền khách, điều chỉnh và chiết khấu đã nằm ở sổ chung <b>${esc(targetName)}</b> (phiếu thu lập ngay trên hoá đơn bán vẫn đi cùng hoá đơn).</p><div class="modal-actions"><button class="btn primary" data-close>Đóng</button></div>`;m.body.querySelector('[data-close]').onclick=m.close;return}
  const label=it=>it.kind==='voucher'?'Thanh toán':Number(it.amount)<0?(it.doc.kind==='discount'?'Chiết khấu':'Điều chỉnh giảm'):'Điều chỉnh tăng';
  m.body.innerHTML=`<p>Các phiếu dưới đây đang nằm ở kho hàng. Chuyển về sổ chung <b>${esc(targetName)}</b>: số phiếu được đánh lại theo sổ chung (số cũ ghi trong diễn giải), tiền của phiếu thu chuyển sang quỹ tiền mặt của sổ chung. <b>Tổng nợ của từng khách không đổi.</b> Phiếu thu lập ngay trên hoá đơn bán và chứng từ trong kỳ đã khoá sổ được giữ nguyên.</p>
  <div class="commerce-table"><table class="data-table"><thead><tr><th>Kho</th><th>Chứng từ</th><th>Ngày</th><th>Khách hàng</th><th>Loại</th><th class="money">Số tiền</th></tr></thead><tbody>${items.map(it=>`<tr><td>${esc(it.fromName)}</td><td>${esc(it.doc.no||it.doc.docNo)}</td><td>${dmy(it.doc.date)}</td><td>${esc(it.customer.code)} · ${esc(it.customer.name)}</td><td>${label(it)}</td><td class="money">${fmt(Math.abs(it.amount))}</td></tr>`).join('')}</tbody></table></div>
  <p class="cloud-error" data-error></p><div class="modal-actions"><button class="btn outline" data-close>Đóng</button><button class="btn primary" data-go>Chuyển ${fmt(items.length)} phiếu</button></div>`;
  m.body.querySelector('[data-close]').onclick=m.close;
  m.body.querySelector('[data-go]').onclick=async e=>{const b=e.target;b.disabled=true;b.textContent='Đang chuyển…';const done2=[];
    try{
      for(const from of [...new Set(items.map(it=>it.from))]){
        const part=items.filter(it=>it.from===from);
        await c.updateSpace(target,next=>putInCommon(next,part,spaces));   // add first: safe to run again
        await c.updateSpace(from,next=>takeOutOf(next,part));
        done2.push(`${part[0].fromName}: ${fmt(part.length)} phiếu`);
      }
      m.body.innerHTML=`<div class="import-report"><h3>Đã chuyển về sổ chung</h3>${done2.map(x=>`<p>${esc(x)}</p>`).join('')}</div><div class="modal-actions"><button class="btn primary" data-close>Xong</button></div>`;
      m.body.querySelector('[data-close]').onclick=m.close;debtChanged();c.toast('Đã chuyển phiếu công nợ về sổ chung');done?.();
    }catch(err){m.body.querySelector('[data-error]').textContent='Lỗi: '+err.message+(done2.length?' (đã xong: '+done2.join('; ')+'). Bấm lại để làm tiếp, phiếu đã chuyển sẽ không bị chuyển hai lần.':'');b.disabled=false;b.textContent='Thử lại'}};
}
