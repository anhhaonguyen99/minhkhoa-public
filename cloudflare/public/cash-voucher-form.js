// Mẫu lập / sửa một phiếu thu hoặc phiếu chi ở Sổ quỹ chung, bố cục như KiotViet. Có 4 mẫu:
// thu tiền mặt, thu ngân hàng, chi tiền mặt, chi ngân hàng (fund 'cash' | 'bank').
//  Mã phiếu | Thời gian
//  Loại thu/chi | Người thu/chi (nhân viên)
//  Đối tượng nộp/nhận | Tên người nộp/nhận (Tạo mới)
//  [ngân hàng] Phương thức thanh toán | Tài khoản nhận/chi      ([tiền mặt] quỹ tiền mặt nếu có nhiều quỹ)
//  Số tiền | Ghi cho kho
//  Ghi chú
//  ☑ Hạch toán vào kết quả hoạt động kinh doanh: tích = khoản thu / chi tính vào doanh thu khác / chi phí
//    (báo cáo), không tích = không tính. Chỉ áp dụng cho Thu nhập khác / Chi phí khác và loại tự tạo;
//    thu nợ khách, trả nợ NCC, chuyển quỹ không phải doanh thu / chi phí nên luôn không tính.
// Nút: Bỏ qua · Lưu & In (in phiếu khổ A5) · Lưu.
import {modal} from './compact-ui.js';
import {openCategoryEditor} from './cash-categories.js';
import {esc} from './workspace-redesign.js';
import {postVoucher,reviseVoucher,nextVoucherNo,typeOptions,typeValue,readType,addCashCategory,reasonLabel} from './cashbook.js';
import {prepareCommon,ensureCustomer,COMMON} from './common-book.js';
import {debtChanged} from './all-spaces.js';
import {moneyValue,parseMoney} from './money-field.js';
import {KHO_IDS,KHO_LABEL,DEFAULT_KHO,cleanKho} from './kho-tag.js';
import {gidOf} from './customer-sync.js';
import {nextCustomerCode} from './customer-register.js';
import {amountInWords} from './invoice-template.js';
import {refreshFunds,openCommonAccounts} from './common-cash.js';

const fmt=n=>new Intl.NumberFormat('vi-VN').format(Math.round(Number(n||0)));
const vnLocal=(ms=Date.now())=>new Date(ms+7*3600e3).toISOString().slice(0,16);
const localOf=v=>{const t=Date.parse(v.soldAt||v.createdAt||'');return !Number.isNaN(t)&&vnLocal(t).slice(0,10)===v.date?vnLocal(t):v.date+'T08:00'};
const PARTY={customer:'Khách hàng',supplier:'Nhà cung cấp',staff:'Nhân viên',other:'Khác'};
const METHODS=['Chuyển khoản','Thẻ','Ví điện tử','Khác'];
export const ACCOUNTED=v=>v?.inResult===true&&(v.reason==='other_income'||v.reason==='other_expense')&&v.status!=='cancelled';
// Trường thêm của mẫu này, giữ khi sửa phiếu (cashbook.reviseVoucher giữ các trường đã biết).
const EXTRA=['handler','method','partyType','inResult'];

export async function openVoucherForm(c,{kind='receipt',fund='cash',existing=null,done}={}){
  if(c.readonly)return;
  kind=existing?.kind||kind;const receipt=kind==='receipt',word=receipt?'thu':'chi';
  const m=modal('…');m.root.querySelector('.commerce-dialog')?.classList.add('voucher-dialog');
  const h2=m.root.querySelector('h2');
  m.body.innerHTML='<p>Đang tải quỹ / tài khoản…</p>';
  let common;try{common=prepareCommon(structuredClone((await c.readSpace(COMMON)).data||{}))}catch(err){m.body.innerHTML=`<p class="cloud-error">${esc(err.message)}</p>`;return}
  if(existing){const live=common.cashVouchers.find(v=>v.id===existing.id);if(!live){m.body.innerHTML='<p class="cloud-error">Không tìm thấy phiếu (có thể đã bị xoá).</p>';return}existing=live;fund=common.cashAccounts.find(a=>a.id===existing.accountId)?.type==='bank'?'bank':'cash'}
  const bank=fund==='bank';
  h2.textContent=existing?`Sửa phiếu ${word} ${bank?'ngân hàng':'tiền mặt'} · ${existing.no}`:`Tạo phiếu ${word} ${bank?'ngân hàng':'tiền mặt'}`;
  const all=common.cashAccounts.filter(a=>!a.closed||a.id===existing?.accountId||a.id===existing?.counterAccountId);
  const accounts=all.filter(a=>(a.type==='bank')===bank),accName=a=>`${a.name}${a.type==='bank'&&a.accountNumber?' · '+a.accountNumber:''}`;
  if(!accounts.length){m.body.innerHTML=`<p>Sổ quỹ chưa có ${bank?'tài khoản ngân hàng':'quỹ tiền mặt'} nào đang dùng.</p><div class="modal-actions"><button type="button" class="btn outline" data-close>Đóng</button><button type="button" class="btn primary" data-open-accounts>Mở Quỹ &amp; tài khoản để thêm</button></div>`;
    m.body.querySelector('[data-close]').onclick=m.close;m.body.querySelector('[data-open-accounts]').onclick=()=>{m.close();openCommonAccounts(c)};return}
  const local=c.getState();let customers=[];
  const loadCustomers=()=>{customers=[...new Map([...(local.customers||[]),...(c.getState().customers||[]),...(common.customers||[])].map(x=>[gidOf(x),x])).values()].sort((a,b)=>String(a.name).localeCompare(String(b.name),'vi'))};loadCustomers();
  const suppliers=[...new Set([...(common.suppliers||[]).map(x=>x.name),...(local.suppliers||[]).map(x=>x.name),...(local.inventoryDocs||[]).filter(d=>d.supplier).map(d=>d.supplier),...common.cashVouchers.filter(v=>v.reason==='supplier'||v.partyType==='supplier').map(v=>v.party)].filter(Boolean))].sort((a,b)=>a.localeCompare(b,'vi'));
  const others=[...new Set(common.cashVouchers.filter(v=>v.party&&v.reason!=='supplier'&&v.partyType!=='supplier').map(v=>v.party))].sort((a,b)=>a.localeCompare(b,'vi'));
  const me=c.displayName||c.username||'';
  const staff=[...new Set([me,...common.cashVouchers.map(v=>v.handler)].filter(Boolean))];
  const ex=existing||{},exType=existing?typeValue(ex):'';
  const exGid=gidOf(common.customers.find(x=>x.id===ex.customerId)||{});
  const typeSelect=sel=>`<option value="">Chọn loại ${word}</option>${typeOptions(common,kind).map(o=>`<option value="${esc(o.value)}" ${o.value===sel?'selected':''}>${esc(o.label)}</option>`).join('')}<option value="__new">＋ Tạo loại ${word} mới…</option>${c.role==='admin'&&!c.readonly?`<option value="__edit">✎ Sửa danh sách loại ${word}…</option>`:''}`;
  const fundOpts=(list,sel,skip='')=>list.filter(a=>a.id!==skip).map(a=>`<option value="${esc(a.id)}" ${a.id===sel?'selected':''}>${esc(accName(a))}</option>`).join('');
  const custOpts=()=>`<option value="">Tìm khách hàng</option>${customers.map(x=>`<option value="${esc(gidOf(x))}" ${gidOf(x)===exGid?'selected':''}>${esc(x.code?x.code+' · ':'')}${esc(x.name)}</option>`).join('')}`;
  const who=receipt?'nộp':'nhận';
  m.body.innerHTML=`<form class="voucher-form" autocomplete="off">
    <div class="vf-grid">
      <label>Mã phiếu<input name="no" placeholder="Tự động" ${existing?`value="${esc(ex.no)}" disabled`:''}></label>
      <label>Thời gian<input name="at" type="datetime-local" required value="${esc(existing?localOf(ex):vnLocal())}"></label>
      <label>Loại ${word}<select name="type" required>${typeSelect(exType)}</select></label>
      <label>Người ${word}<select name="handler">${staff.map(s=>`<option ${s===(ex.handler||me)?'selected':''}>${esc(s)}</option>`).join('')}</select></label>
      <label data-row="party">Đối tượng ${who}<select name="partyType">${Object.entries(PARTY).map(([k,t])=>`<option value="${k}" ${k===(ex.partyType||(ex.reason==='customer'?'customer':ex.reason==='supplier'?'supplier':'other'))?'selected':''}>${t}</option>`).join('')}</select></label>
      <label data-row="name"><span class="vf-label-line">Tên người ${who}<button type="button" class="link-btn" data-new-party>Tạo mới</button></span>
        <span data-name="customer"><select name="customerKey">${custOpts()}</select></span>
        <span data-name="text"><input name="party" list="vf-party-list" placeholder="Tìm người ${who}" value="${esc(ex.reason==='customer'?'':ex.party||'')}"><datalist id="vf-party-list"></datalist></span></label>
      <label data-row="counter" hidden>${receipt?'Từ quỹ (chuyển đi)':'Sang quỹ (nhận tiền)'}<select name="counterAccountId"></select></label>
      <span data-row="counter-gap" hidden></span>
      ${bank?`<label>Phương thức thanh toán<select name="method"><option value="">Chọn phương thức</option>${METHODS.map(x=>`<option ${x===(ex.method||'Chuyển khoản')?'selected':''}>${x}</option>`).join('')}</select></label>
      <label>Tài khoản ${receipt?'nhận':'chi'}<select name="accountId" required>${accounts.length>1&&!existing?'<option value="">Chọn tài khoản</option>':''}${fundOpts(accounts,ex.accountId||(accounts.length===1?accounts[0].id:''))}</select></label>`
      :accounts.length>1?`<label class="vf-wide">Quỹ tiền mặt<select name="accountId" required>${fundOpts(accounts,ex.accountId||accounts[0].id)}</select></label>`:`<input type="hidden" name="accountId" value="${esc(accounts[0].id)}">`}
      <label>Số tiền<input name="amount" class="vf-amount" inputmode="numeric" data-money placeholder="0" value="${existing?moneyValue(ex.amount):''}" required></label>
      <label>Ghi cho kho<select name="kho">${KHO_IDS.map(k=>`<option value="${k}" ${k===(ex.kho||DEFAULT_KHO)?'selected':''}>${esc(KHO_LABEL[k])}</option>`).join('')}</select></label>
      <label class="vf-wide">Ghi chú<textarea name="note" rows="3" placeholder="Nhập ghi chú">${esc(ex.note||'')}</textarea></label>
    </div>
    <label class="vf-check"><input type="checkbox" name="inResult"> <span>Hạch toán vào kết quả hoạt động kinh doanh</span> <span class="vf-info" title="Tích: khoản ${word} này được tính vào ${receipt?'doanh thu (thu nhập khác)':'chi phí'} trên Tổng quan. Không tích: chỉ ghi sổ quỹ, không tính.">ⓘ</span></label>
    <p class="vf-check-note muted" data-result-note></p>
    <p class="cloud-error" data-error role="alert"></p>
    <div class="modal-actions vf-actions"><button type="button" class="btn outline" data-close>Bỏ qua</button><button type="button" class="btn outline" data-save-print>Lưu &amp; In</button><button class="btn primary" type="submit">Lưu</button></div></form>`;
  const form=m.body.querySelector('form'),el=n=>form.elements[n],type=el('type'),pt=el('partyType'),q=s=>form.querySelector(s);
  const cust=el('customerKey');c.enhanceSelect?.(cust,'customer');
  const resultBox=el('inResult');let want=existing?ex.inResult===true:true; // ý người dùng; chỉ áp dụng khi loại cho phép hạch toán
  let last=type.value;
  const sync=()=>{
    if(type.value==='__new'){type.value=last;newType();return}if(type.value==='__edit'){type.value=last;openCategoryEditor(c,kind,cats=>{common.cashCategories=cats;const v=type.value;type.innerHTML=typeSelect(v);type.value=v;sync()});return}last=type.value;
    const t=type.value,r=t.startsWith('cat:')?(receipt?'other_income':'other_expense'):t,transfer=r==='transfer_in'||r==='transfer_out';
    if(r==='customer'){pt.value='customer';pt.disabled=true}else if(r==='supplier'){pt.value='supplier';pt.disabled=true}else pt.disabled=false;
    q('[data-row="party"]').hidden=transfer;q('[data-row="name"]').hidden=transfer;q('[data-row="counter"]').hidden=!transfer;q('[data-row="counter-gap"]').hidden=!transfer;
    if(transfer){const sel=el('counterAccountId'),keep=sel.value||ex.counterAccountId;sel.innerHTML=fundOpts(all,keep,el('accountId').value);if(!sel.value)sel.selectedIndex=0}
    const isCust=pt.value==='customer';q('[data-name="customer"]').hidden=!isCust;q('[data-name="text"]').hidden=isCust;
    q('#vf-party-list').innerHTML=(pt.value==='supplier'?suppliers:others).map(x=>`<option value="${esc(x)}">`).join('');
    const can=!t||r==='other_income'||r==='other_expense';resultBox.disabled=!can;resultBox.checked=can&&want;
    q('[data-result-note]').textContent=!t?'':can?(resultBox.checked?`Đang hạch toán: khoản ${word} này được tính vào ${receipt?'doanh thu (thu nhập khác)':'chi phí'} trên Tổng quan.`:`Không hạch toán: chỉ ghi sổ quỹ, không tính vào ${receipt?'doanh thu':'chi phí'}.`)
      :r==='customer'?'Thu nợ khách: trừ vào công nợ khách, không phải doanh thu nên không hạch toán.':r==='supplier'?'Trả nợ NCC: trừ vào nợ phải trả, không phải chi phí nên không hạch toán.':'Chuyển tiền giữa các quỹ: không phải doanh thu / chi phí. App tự tạo phiếu đối ứng ở quỹ kia.';
  };
  type.onchange=sync;pt.onchange=sync;resultBox.onchange=()=>{want=resultBox.checked;sync()};el('accountId').addEventListener?.('change',sync);
  // "Tạo mới": khách hàng → thêm khách (dùng chung các kho); NCC / khác → gõ tên mới vào ô.
  q('[data-new-party]').onclick=()=>{if(pt.value!=='customer'){const i=el('party');i.value='';i.placeholder=`Gõ tên ${PARTY[pt.value].toLowerCase()} mới`;i.focus();return}newCustomer()};
  const newCustomer=()=>{const d=modal('Thêm khách hàng');d.body.innerHTML=`<form class="form-grid"><label>Tên khách hàng<input name="name" required></label><label>Điện thoại<input name="phone" inputmode="tel"></label><label>Địa chỉ<input name="address"></label><p class="cloud-error full-row" data-error role="alert"></p><div class="modal-actions full-row"><button type="button" class="btn outline" data-close>Huỷ</button><button class="btn primary" type="submit">Lưu khách hàng</button></div></form>`;
    const f=d.body.querySelector('form');d.body.querySelector('[data-close]').onclick=d.close;f.elements.name.focus();
    f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector('[type="submit"]');b.disabled=true;
      try{const name=f.elements.name.value.trim().replace(/\s+/g,' ');if(!name)throw Error('Nhập tên khách hàng.');
        if(customers.some(x=>String(x.name).trim().toLocaleLowerCase('vi')===name.toLocaleLowerCase('vi')))throw Error('Tên khách hàng đã có.');
        const next=structuredClone(c.getState()),code=nextCustomerCode([...next.customers,...customers]),nc={id:c.id('c'),code,name,phone:f.elements.phone.value.trim(),address:f.elements.address.value.trim(),openingDebt:0,historicalSales:0,historicalNetSales:0,lastTransactionDate:''};
        next.customers.push(nc);await c.commit(next);local.customers=next.customers;loadCustomers();
        cust.innerHTML=custOpts();cust.value=gidOf(nc);cust.dispatchEvent(new Event('change'));cust.closest('[data-name]').querySelector('.search-combo-input')&&(cust.closest('[data-name]').querySelector('.search-combo-input').value=`${code} · ${name}`);
        d.close();c.toast?.(`Đã thêm khách ${code} · ${name}`)}catch(err){f.querySelector('[data-error]').textContent=err.message;b.disabled=false}}};
  const newType=()=>{const d=modal(`Tạo loại ${word} mới`);d.body.innerHTML=`<form><label>Tên loại ${word}<input name="name" required maxlength="60" placeholder="${receipt?'VD: Thu tiền thuê kho':'VD: Chi tiền điện'}"></label><p class="muted">Phiếu loại này ghi như ${receipt?'Thu nhập khác':'Chi phí khác'} (không trừ nợ khách / NCC), hiện đúng tên loại trên sổ quỹ.</p><p class="cloud-error" data-error role="alert"></p><div class="modal-actions"><button type="button" class="btn outline" data-close>Huỷ</button><button class="btn primary" type="submit">Tạo loại</button></div></form>`;
    const f=d.body.querySelector('form');d.body.querySelector('[data-close]').onclick=d.close;f.elements.name.focus();
    f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector('[type="submit"]');b.disabled=true;
      try{addCashCategory(structuredClone(common),kind,f.elements.name.value);const {result:cat,data}=await c.updateSpace(COMMON,next=>addCashCategory(next,kind,f.elements.name.value));
        common.cashCategories=data.cashCategories;type.innerHTML=typeSelect('cat:'+cat.id);type.value='cat:'+cat.id;sync();d.close();c.toast?.(`Đã tạo loại ${word} "${cat.name}"`)}catch(err){f.querySelector('[data-error]').textContent=err.message;b.disabled=false}}};
  sync();
  m.body.querySelector('[data-close]').onclick=m.close;
  const ids=[],make=p=>{const i=make.n++;return ids[i]||(ids[i]=c.id(p))};
  const save=async andPrint=>{const btns=[...form.querySelectorAll('.vf-actions button')];if(btns.some(b=>b.disabled))return;btns.forEach(b=>b.disabled=true);
    try{
      const v=Object.fromEntries(new FormData(form)),at=v.at||'';
      if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at))throw Error('Nhập thời gian hợp lệ (ngày và giờ).');
      if(!type.value)throw Error(`Chọn loại ${word}.`);
      const tp=readType(common,kind,type.value),r=tp.reason,transfer=r.startsWith('transfer');
      const accountId=el('accountId').value;if(!accountId)throw Error(bank?`Chọn tài khoản ${receipt?'nhận':'chi'}.`:'Chọn quỹ tiền mặt.');
      if(bank&&!el('method').value)throw Error('Chọn phương thức thanh toán.');
      const amount=parseMoney(v.amount,{empty:NaN});if(!Number.isSafeInteger(amount)||amount<=0)throw Error('Số tiền phải là số nguyên đồng lớn hơn 0.');
      const partyType=transfer?'':pt.value,customerKey=partyType==='customer'?cust.value:'',party=transfer||partyType==='customer'?'':String(v.party||'').trim();
      if(r==='customer'&&!customerKey)throw Error('Chọn khách hàng nộp tiền.');
      if(r==='supplier'&&!party)throw Error('Nhập tên nhà cung cấp.');
      if(transfer&&(!el('counterAccountId').value||el('counterAccountId').value===accountId))throw Error('Chọn quỹ bên kia (khác quỹ của phiếu).');
      const date=at.slice(0,10),src=[{id:c.scope,data:c.getState()},{id:COMMON,data:common}];
      const extra={handler:el('handler').value,partyType,inResult:!resultBox.disabled&&resultBox.checked,...(bank?{method:el('method').value}:{})};
      const {result:saved,data}=await c.updateSpace(COMMON,next=>{prepareCommon(next);make.n=0;
        const customerId=customerKey?ensureCustomer(next,customerKey,src).id:'';
        // Khách ở loại thu / chi khác (không phải thu nợ): chỉ ghi tên, không đụng công nợ.
        const partyName=r!=='customer'&&customerKey?(customers.find(x=>gidOf(x)===customerKey)?.name||''):party;
        const input={kind,date,accountId,reason:r,category:tp.category,categoryId:tp.categoryId,customerId:r==='customer'?customerId:'',counterAccountId:transfer?el('counterAccountId').value:'',party:partyName,note:v.note||'',amount,no:existing?'':String(v.no||'').trim()};
        let x;if(existing){x=reviseVoucher(next,existing.id,input,make);x.editedAt=new Date().toISOString();if(c.username)x.editedBy=c.username}else{x=postVoucher(next,input,make);if(c.username)x.createdBy=c.username}
        for(const y of next.cashVouchers.filter(y=>y.id===x.id||y.id===x.pairId)){y.soldAt=at+':00+07:00';y.kho=cleanKho(v.kho);for(const k of EXTRA)delete y[k];Object.assign(y,y.id===x.id?extra:{handler:extra.handler,inResult:false})}
        if(r!=='customer'&&customerKey)x.partyId=customerKey;
        return structuredClone(x)});
      refreshFunds(data.cashAccounts);debtChanged();m.close();c.render?.();c.toast?.(`Đã lưu phiếu ${saved.no}`);done?.();
      if(andPrint)printVoucher(saved,data);
    }catch(err){form.querySelector('[data-error]').textContent=err.message}finally{btns.forEach(b=>b.disabled=false)}};
  form.onsubmit=e=>{e.preventDefault();save(false)};
  q('[data-save-print]').onclick=()=>{if(form.reportValidity())save(true)};
  // Gợi ý số phiếu sẽ cấp.
  if(!existing){const hint=()=>{const a=el('accountId').value;el('no').placeholder=a?'Tự động: '+nextVoucherNo(common,kind,{accountId:a}):'Tự động'};hint();el('accountId').addEventListener?.('change',hint)}
}

// In phiếu thu / chi khổ A5 (cửa sổ in của trình duyệt).
export function printVoucher(v,state){
  const receipt=v.kind==='receipt',acc=(state.cashAccounts||[]).find(a=>a.id===v.accountId),cu=(state.customers||[]).find(x=>x.id===v.customerId);
  const t=Date.parse(v.soldAt||''),stamp=Number.isNaN(t)?v.date.split('-').reverse().join('/'):new Date(t+7*3600e3).toISOString().slice(0,16).replace(/(\d+)-(\d+)-(\d+)T(.+)/,'$3/$2/$1 $4');
  const row=(k,val)=>val?`<tr><th>${k}</th><td>${esc(val)}</td></tr>`:'';
  const html=`<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>${receipt?'Phiếu thu':'Phiếu chi'} ${esc(v.no)}</title><style>
    @page{size:A5 landscape;margin:12mm}body{font:14px/1.5 Arial,sans-serif;color:#111}h1{text-align:center;margin:0 0 2px;font-size:22px;letter-spacing:1px}
    .sub{text-align:center;margin:0 0 14px}table{width:100%;border-collapse:collapse}th{text-align:left;width:34%;font-weight:400;color:#444;padding:4px 0;vertical-align:top}td{padding:4px 0}
    .amt{font-size:18px;font-weight:700}.sign{display:grid;grid-template-columns:repeat(4,1fr);text-align:center;margin-top:26px}.sign small{display:block;color:#666}</style></head><body>
    <h1>${receipt?'PHIẾU THU':'PHIẾU CHI'}</h1><p class="sub">Số: <b>${esc(v.no)}</b> · ${esc(stamp)}</p>
    <table>${row(receipt?'Người nộp tiền':'Người nhận tiền',cu?.name||v.party)}${row('Loại '+(receipt?'thu':'chi'),reasonLabel(v))}${row(receipt?'Quỹ / tài khoản nhận':'Quỹ / tài khoản chi',acc?`${acc.name}${acc.accountNumber?' · '+acc.accountNumber:''}`:'')}${row('Phương thức',v.method)}
    <tr><th>Số tiền</th><td class="amt">${fmt(v.amount)} ₫</td></tr>${row('Bằng chữ',amountInWords(v.amount))}${row('Ghi chú',v.note)}</table>
    <div class="sign">${(receipt?['Người lập phiếu','Người nộp tiền','Thủ quỹ','Kế toán']:['Người lập phiếu','Người nhận tiền','Thủ quỹ','Kế toán']).map(x=>`<div><b>${x}</b><small>(Ký, ghi rõ họ tên)</small></div>`).join('')}</div></body></html>`;
  const w=window.open('','_blank','width=900,height=650');if(!w){alert('Trình duyệt chặn cửa sổ in. Cho phép cửa sổ bật lên rồi thử lại.');return}
  w.document.open();w.document.write(html);w.document.close();
  // In từ trang mẹ: cửa sổ in kế thừa CSP của app, script nội tuyến bên trong bị chặn.
  setTimeout(()=>{try{w.focus();w.print()}finally{setTimeout(()=>{try{w.close()}catch{}},300)}},250);
}
