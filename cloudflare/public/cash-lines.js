// Lập phiếu thu / phiếu chi ở Sổ quỹ chung, nhập được nhiều phiếu một lần. Các trường giống mẫu KiotViet:
// Mã phiếu (bỏ trống = tự cấp tiếp theo mã đang có của quỹ), Thời gian, Loại thu / chi, Người nộp / nhận,
// Giá trị, Quỹ, Ghi chú; thêm "Ghi cho kho" để chia số liệu theo kho.
//  - Loại thu: Thu của khách (trừ nợ khách) · Thu nhập khác · Thu chuyển tiền từ quỹ khác.
//  - Loại chi: Chi trả nhà cung cấp · Chi phí khác · Chi chuyển tiền sang quỹ khác.
//  - Chuyển quỹ: chọn quỹ bên kia; app tự tạo phiếu đối ứng (thu chuyển quỹ → phiếu chi ở quỹ chuyển đi,
//    chi chuyển quỹ → phiếu thu ở quỹ nhận), xem postVoucher trong cashbook.js.
// Mỗi dòng thành một phiếu riêng; tất cả ghi trong một lần lưu, lỗi một dòng thì không dòng nào được ghi.
import {modal} from './compact-ui.js';
import {openCategoryEditor} from './cash-categories.js';
import {esc} from './workspace-redesign.js';
import {postVoucher,nextVoucherNo,typeOptions,readType,addCashCategory} from './cashbook.js';
import {prepareCommon,ensureCustomer,COMMON} from './common-book.js';
import {debtChanged} from './all-spaces.js';
import {vnLocal,readTime} from './debt-adjust-edit.js';
import {moneyInput} from './commerce-actions.js';
import {KHO_IDS,KHO_LABEL,DEFAULT_KHO,cleanKho} from './kho-tag.js';
import {gidOf} from './customer-sync.js';
import {refreshFunds,openCommonAccounts} from './common-cash.js';
import {openVoucherForm} from './cash-voucher-form.js';

const fmt=n=>new Intl.NumberFormat('vi-VN').format(Math.round(Number(n||0)));

// Chọn mẫu: bấm "＋ Phiếu thu" / "＋ Phiếu chi" hiện hai lựa chọn tiền mặt / tài khoản ngân hàng.
export function openCashMenu(c,kind,anchor,done){
  document.querySelector('.cash-new-menu')?.remove();
  const receipt=kind==='receipt',menu=document.createElement('div');menu.className='cash-new-menu';menu.setAttribute('role','menu');
  menu.innerHTML=`<button type="button" data-fund="cash"><b>Phiếu ${receipt?'thu':'chi'} tiền mặt</b><small>Quỹ tiền mặt</small></button><button type="button" data-fund="bank"><b>Phiếu ${receipt?'thu':'chi'} ngân hàng</b><small>Tài khoản ngân hàng (chuyển khoản, thẻ…)</small></button>`;
  document.body.append(menu);const r=anchor.getBoundingClientRect();
  // Nút gốc bị ẩn (điện thoại: bấm từ bảng thao tác "⋯") thì mở ở góc dưới bên phải, ngay chỗ vừa bấm.
  if(!r.width&&!r.height){menu.style.top='auto';menu.style.left='auto';menu.style.right='12px';menu.style.bottom='calc(16px + env(safe-area-inset-bottom,0px))'}
  else{menu.style.top=(r.bottom+6)+'px';menu.style.left=Math.max(8,Math.min(r.right-menu.offsetWidth,innerWidth-menu.offsetWidth-8))+'px'}
  const close=()=>{menu.remove();document.removeEventListener('pointerdown',away,true);document.removeEventListener('keydown',esc_,true)};
  const away=e=>{if(!menu.contains(e.target)&&e.target!==anchor)close()},esc_=e=>{if(e.key==='Escape')close()};
  setTimeout(()=>{document.addEventListener('pointerdown',away,true);document.addEventListener('keydown',esc_,true)});
  menu.querySelectorAll('[data-fund]').forEach(b=>b.onclick=()=>{close();openVoucherForm(c,{kind,fund:b.dataset.fund,done})});
  menu.querySelector('button').focus();
}

// fund: 'cash' (quỹ tiền mặt) | 'bank' (tài khoản ngân hàng) | '' (mọi quỹ).
export async function openCashLines(c,kind='receipt',done,fund=''){
  if(c.readonly)return;
  const receipt=kind==='receipt',word=receipt?'thu':'chi',fundWord=fund==='cash'?' tiền mặt':fund==='bank'?' tài khoản':'';
  const m=modal((receipt?'Tạo phiếu thu':'Tạo phiếu chi')+fundWord);m.root.querySelector('.commerce-dialog')?.classList.add('cash-lines-dialog');
  m.body.innerHTML='<p>Đang tải quỹ / tài khoản…</p>';
  let common;try{common=prepareCommon(structuredClone((await c.readSpace(COMMON)).data||{}))}catch(err){m.body.innerHTML=`<p class="cloud-error">${esc(err.message)}</p>`;return}
  const local=c.getState(),customers=[...new Map([...(local.customers||[]),...(common.customers||[])].map(x=>[gidOf(x),x])).values()].sort((a,b)=>String(a.name).localeCompare(String(b.name),'vi'));
  const suppliers=[...new Set([...(common.suppliers||[]).map(x=>x.name),...(local.suppliers||[]).map(x=>x.name),...(local.inventoryDocs||[]).filter(d=>d.supplier).map(d=>d.supplier),...common.cashVouchers.filter(v=>v.reason==='supplier').map(v=>v.party)].filter(Boolean))].sort((a,b)=>a.localeCompare(b,'vi'));
  const all=common.cashAccounts.filter(a=>!a.closed),accName=a=>`${a.name}${a.type==='bank'&&a.accountNumber?' · '+a.accountNumber:''}`;
  const accounts=fund?all.filter(a=>(a.type==='bank')===(fund==='bank')):all;
  if(!accounts.length){m.body.innerHTML=`<p>Sổ quỹ chưa có ${fund==='bank'?'tài khoản ngân hàng':'quỹ tiền mặt'} nào đang dùng.</p><div class="modal-actions"><button type="button" class="btn outline" data-close>Đóng</button><button type="button" class="btn primary" data-open-accounts>Mở Quỹ &amp; tài khoản để thêm</button></div>`;
    m.body.querySelector('[data-close]').onclick=m.close;m.body.querySelector('[data-open-accounts]').onclick=()=>{m.close();openCommonAccounts(c)};return}
  const fundOptions=(sel,skip='',list=accounts)=>list.filter(a=>a.id!==skip).map(a=>`<option value="${esc(a.id)}" ${a.id===sel?'selected':''}>${esc(accName(a))}</option>`).join('');
  const typeSelect=sel=>`${typeOptions(common,kind).map(o=>`<option value="${esc(o.value)}" ${o.value===sel?'selected':''}>${esc(o.label)}</option>`).join('')}<option value="__new">＋ Tạo loại ${word} mới…</option>${c.role==='admin'&&!c.readonly?`<option value="__edit">✎ Sửa danh sách loại ${word}…</option>`:''}`;
  const line=(v={})=>`<div class="cash-line" data-line>
    <div class="cash-line-main">
      <label class="cl-no">Mã phiếu<input name="no" placeholder="Tự động" autocomplete="off"><small data-no-hint></small></label>
      <label class="cl-at">Thời gian<input name="at" type="datetime-local" value="${esc(v.at||vnLocal())}"></label>
      <label class="cl-type">Loại ${word}<select name="reason">${typeSelect(v.reason||(receipt?'customer':'supplier'))}</select></label>
      <label class="cl-who"><span data-who-label>${receipt?'Người nộp':'Người nhận'}</span>
        <span data-who="customer"><select name="customerKey"><option value="">Chọn khách hàng</option>${customers.map(x=>`<option value="${esc(gidOf(x))}">${esc(x.code?x.code+' · ':'')}${esc(x.name)}</option>`).join('')}</select></span>
        <span data-who="supplier" hidden><input name="supplier" list="cash-line-suppliers" placeholder="Tên nhà cung cấp"></span>
        <span data-who="party" hidden><input name="party" placeholder="Tên người ${receipt?'nộp':'nhận'} (có thể bỏ trống)"></span>
        <span data-who="fund" hidden><select name="counterAccountId"></select></span></label>
      <label class="cl-amount">Giá trị (₫)<input name="amount" inputmode="numeric" data-money placeholder="Ví dụ: 600.000"></label>
    </div>
    <div class="cash-line-more">
      <label class="cl-fund">${fund==='bank'?(receipt?'Tài khoản nhận tiền':'Tài khoản chi tiền'):receipt?'Quỹ nhận tiền':'Quỹ chi tiền'}<select name="accountId">${fundOptions(v.accountId||accounts[0]?.id)}</select></label>
      <label class="cl-kho">Ghi cho kho<select name="kho">${KHO_IDS.map(k=>`<option value="${k}" ${k===(v.kho||DEFAULT_KHO)?'selected':''}>${esc(KHO_LABEL[k])}</option>`).join('')}</select></label>
      <label class="cl-note">Ghi chú<input name="note" placeholder="Ghi chú"></label>
      <button type="button" class="btn outline cl-rm" data-line-rm title="Bỏ dòng này" aria-label="Bỏ dòng">✕</button>
    </div>
    <p class="cash-line-pair muted" data-pair hidden></p>
  </div>`;
  m.body.innerHTML=`<form class="cash-lines-form"><p class="muted">Mỗi dòng là một phiếu ${word} ở sổ quỹ chung, tính vào kho chọn ở dòng đó. ${receipt?'Thu của khách thì trừ vào nợ của khách.':'Chi trả nhà cung cấp thì trừ vào nợ phải trả NCC.'} Mã phiếu bỏ trống thì app tự cấp số tiếp theo của quỹ.</p>
    <datalist id="cash-line-suppliers">${suppliers.map(x=>`<option value="${esc(x)}">`).join('')}</datalist>
    <div class="cash-lines" data-lines>${line()}</div>
    <div class="cash-lines-foot"><button type="button" class="btn outline" data-line-add>＋ Thêm phiếu</button><span class="muted" data-count>0 phiếu</span><b class="cash-lines-sum">Tổng: <span data-sum>0 ₫</span></b></div>
    <p class="cloud-error" data-error role="alert"></p><div class="modal-actions"><button type="button" class="btn outline" data-close>Huỷ</button><button class="btn primary" type="submit">Lưu phiếu ${word}</button></div></form>`;
  const form=m.body.querySelector('form'),box=form.querySelector('[data-lines]'),lines=()=>[...box.querySelectorAll('[data-line]')];
  // Gợi ý mã phiếu tự cấp: tính lần lượt như khi lưu (các dòng trước cùng quỹ đã chiếm số).
  const hints=()=>{const sim=structuredClone({cashAccounts:common.cashAccounts,cashVouchers:common.cashVouchers.map(v=>({no:v.no})),deletedDocs:common.deletedDocs||[]});
    for(const r of lines()){const q=n=>r.querySelector(`[name="${n}"]`).value,own=q('no').trim().toUpperCase();
      const no=own||nextVoucherNo(sim,kind,{accountId:q('accountId')});sim.cashVouchers.push({no});
      r.querySelector('[name="no"]').placeholder=own?'':no;r.querySelector('[data-no-hint]').textContent=own?'':'tự cấp';
      const pair=r.querySelector('[data-pair]'),t=q('reason');
      if(t==='transfer_in'||t==='transfer_out'){const other=q('counterAccountId'),pno=nextVoucherNo(sim,receipt?'payment':'receipt',{accountId:other});sim.cashVouchers.push({no:pno});
        const a=accounts.find(x=>x.id===other);pair.hidden=false;pair.textContent=a?`Tự tạo kèm phiếu ${receipt?'chi':'thu'} ${pno} ở ${accName(a)} (cùng số tiền, cùng thời gian).`:'Chọn quỹ bên kia.'}else pair.hidden=true}};
  const sum=()=>{let s=0,n=0;for(const r of lines()){try{const a=moneyInput(r.querySelector('[name="amount"]').value);if(a>0){s+=a;n++}}catch{}}form.querySelector('[data-sum]').textContent=fmt(s)+' ₫';form.querySelector('[data-count]').textContent=`${n} phiếu`};
  const wire=r=>{const reason=r.querySelector('[name="reason"]'),fundSel=r.querySelector('[name="accountId"]'),counter=r.querySelector('[name="counterAccountId"]');
    let last=reason.value;
    const show=()=>{if(reason.value==='__new'){reason.value=last;newType(r);return}if(reason.value==='__edit'){reason.value=last;openCategoryEditor(c,kind,cats=>{common.cashCategories=cats;for(const x of form.querySelectorAll('[name="reason"]')){const v=x.value;x.innerHTML=typeSelect(v);x.value=v}});return}last=reason.value;
      const t=reason.value,who=t==='customer'?'customer':t==='supplier'?'supplier':t.startsWith('transfer')?'fund':'party';
      for(const el of r.querySelectorAll('[data-who]'))el.hidden=el.dataset.who!==who;
      r.querySelector('[data-who-label]').textContent=who==='fund'?(receipt?'Từ quỹ (chuyển đi)':'Sang quỹ (nhận tiền)'):receipt?'Người nộp':'Người nhận';
      if(who==='fund'){const keep=counter.value;counter.innerHTML=fundOptions(keep,fundSel.value,all);if(!counter.value)counter.selectedIndex=0}hints()};
    reason.onchange=show;fundSel.addEventListener('change',show);show();c.enhanceSelect?.(r.querySelector('[name="customerKey"]'),'customer')};
  // Tạo loại thu / chi mới: lưu ngay vào sổ chung, mọi dòng thấy loại mới.
  const newType=r=>{const d=modal(`Tạo loại ${word} mới`);d.body.innerHTML=`<form><label>Tên loại ${word}<input name="name" required maxlength="60" placeholder="${receipt?'VD: Thu tiền thuê kho':'VD: Chi tiền điện'}"></label><p class="muted">Phiếu loại này ghi như ${receipt?'Thu nhập khác':'Chi phí khác'} (không trừ nợ khách / NCC), hiện đúng tên loại trên sổ quỹ.</p><p class="cloud-error" data-error role="alert"></p><div class="modal-actions"><button type="button" class="btn outline" data-close>Huỷ</button><button class="btn primary" type="submit">Tạo loại</button></div></form>`;
    const f=d.body.querySelector('form');d.body.querySelector('[data-close]').onclick=d.close;f.elements.name.focus();
    f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector('[type="submit"]');b.disabled=true;
      try{addCashCategory(structuredClone(common),kind,f.elements.name.value);const {result:cat,data}=await c.updateSpace(COMMON,next=>addCashCategory(next,kind,f.elements.name.value));
        common.cashCategories=data.cashCategories;
        for(const x of lines()){const sel=x.querySelector('[name="reason"]'),keep=x===r?'cat:'+cat.id:sel.value;sel.innerHTML=typeSelect(keep);sel.value=keep;sel.dispatchEvent(new Event('change'))}
        d.close();c.toast?.(`Đã tạo loại ${word} "${cat.name}"`)}catch(err){f.querySelector('[data-error]').textContent=err.message;b.disabled=false}}};
  lines().forEach(wire);
  form.querySelector('[data-line-add]').onclick=()=>{const last=lines().at(-1),g=n=>last?.querySelector(`[name="${n}"]`)?.value;box.insertAdjacentHTML('beforeend',line({at:g('at'),kho:g('kho'),reason:g('reason'),accountId:g('accountId')}));const r=lines().at(-1);wire(r);r.querySelector('[name="amount"]').focus();sum()};
  box.onclick=e=>{const b=e.target.closest('[data-line-rm]');if(!b||lines().length===1)return;b.closest('[data-line]').remove();sum();hints()};
  box.oninput=e=>{sum();if(e.target.name==='no')hints()};box.addEventListener('change',e=>{if(['accountId','counterAccountId'].includes(e.target.name))hints()});
  m.body.querySelector('[data-close]').onclick=m.close;
  const ids=[],make=p=>{const i=make.n++;return ids[i]||(ids[i]=c.id(p))};
  form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('[type="submit"]');if(b.disabled)return;b.disabled=true;
    try{
      const rows=[];lines().forEach((r,i)=>{const q=n=>r.querySelector(`[name="${n}"]`).value,fail=msg=>{throw Error(`Dòng ${i+1}: ${msg}`)};if(!q('amount').trim())return;
        let amount;try{amount=moneyInput(q('amount'))}catch(err){fail(err.message)}if(amount<=0)fail('giá trị phải lớn hơn 0.');
        let t;try{t=readTime(q('at'))}catch(err){fail(err.message)}
        let type;try{type=readType(common,kind,q('reason'))}catch(err){fail(err.message)}const reason=type.reason;
        if(reason==='customer'&&!q('customerKey'))fail('chọn khách hàng.');
        if(reason==='supplier'&&!q('supplier').trim())fail('nhập tên nhà cung cấp.');
        if(reason.startsWith('transfer')&&(!q('counterAccountId')||q('counterAccountId')===q('accountId')))fail('chọn quỹ bên kia (khác quỹ của phiếu).');
        rows.push({...t,amount,reason,category:type.category,categoryId:type.categoryId,no:q('no').trim(),customerKey:q('customerKey'),party:reason==='supplier'?q('supplier').trim():reason==='customer'||reason.startsWith('transfer')?'':q('party').trim(),
          counterAccountId:reason.startsWith('transfer')?q('counterAccountId'):'',kho:cleanKho(q('kho')),accountId:q('accountId'),note:q('note').trim()})});
      if(!rows.length)throw Error('Nhập giá trị ít nhất một phiếu.');
      const src=[{id:c.scope,data:local},{id:COMMON,data:common}];
      const {data}=await c.updateSpace(COMMON,next=>{prepareCommon(next);make.n=0;const made=[];
        rows.forEach((l,i)=>{try{const customerId=l.reason==='customer'?ensureCustomer(next,l.customerKey,src).id:'';
          const v=postVoucher(next,{kind,date:l.date,accountId:l.accountId,reason:l.reason,customerId,counterAccountId:l.counterAccountId,party:l.party,category:l.category,categoryId:l.categoryId,amount:l.amount,no:l.no,note:l.note||(l.reason==='customer'?'Khách hàng thanh toán':'')},make);
          for(const x of next.cashVouchers.filter(x=>x.id===v.id||x.id===v.pairId)){x.soldAt=l.at;x.kho=l.kho;if(c.username)x.createdBy=c.username}made.push(v)}catch(err){throw Error(`Dòng ${i+1}: ${err.message}`)}});
        return made});
      refreshFunds(data.cashAccounts);
      debtChanged();m.close();c.render?.();c.toast?.(`Đã lưu ${rows.length} phiếu ${word}, tổng ${fmt(rows.reduce((n,l)=>n+l.amount,0))} ₫`);done?.();
    }catch(err){form.querySelector('[data-error]').textContent=err.message}finally{b.disabled=false}};
}
