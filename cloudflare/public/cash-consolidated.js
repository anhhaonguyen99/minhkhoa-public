// Read-only cashbook across every warehouse the signed-in user can open
// (admin / report accounts see all of them). Cash funds are combined into one
// "Tiền mặt" line; the same bank account used in several warehouses (same bank
// + account number) is combined into one line. Nothing is written back.
import {CASH_REASONS,CASH_KINDS,typeValue,reasonLabel} from './cashbook.js';
import {modal} from './compact-ui.js';
import {esc} from './workspace-redesign.js';
import {spacesFor,liveSpaces} from './all-spaces.js';
import {recordPopup} from './document-view.js';
import {cashActions} from './cash-cancel.js';
import {COMMON} from './common-book.js';
import {khoOf,khoName} from './kho-tag.js';
import {useCommonCash,openCashForm,openCommonAccounts} from './common-cash.js';
import {openCashMenu} from './cash-lines.js';
import {openKvCashImport} from './kv-cash-import.js';
import {exportCashbook} from './cash-export.js';

const NF_VN=new Intl.NumberFormat('vi-VN'),fmt=n=>NF_VN.format(Number(n||0));
const dmy=s=>/^\d{4}-\d{2}-\d{2}$/.test(String(s))?`${s.slice(8,10)}/${s.slice(5,7)}/${s.slice(0,4)}`:esc(s);
const REASONS=CASH_REASONS;
// Giờ lập phiếu (giờ Việt Nam) nếu có.
const hhmm=v=>{const t=Date.parse(v.soldAt||v.createdAt||'');return Number.isNaN(t)?'':new Date(t+7*3600e3).toISOString().slice(11,16)};
const fold=v=>String(v??'').normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/gi,'d').toLowerCase().replace(/[^a-z0-9]/g,'');

// Phiếu có vào Kết quả kinh doanh (trang Hạch toán): thu nhập khác / chi phí khác có tích "Hạch toán vào KQKD".
const inKQ=v=>v.inResult===true&&(v.reason==='other_income'||v.reason==='other_expense');
export function accountKey(a){
  if(a.type!=='bank')return 'cash';
  const number=String(a.accountNumber||'').replace(/\D/g,'');
  return 'bank:'+fold(a.bank)+':'+(number||fold(a.name));
}

// spaces: [{id,name,data}] ; returns groups with per-warehouse rows, vouchers and daily balances.
// Danh sách loại thu / chi để lọc: loại có sẵn và loại tự tạo (sổ chung), theo phiếu thu / chi.
function typeChoices(spaces,kind){
  const kinds=kind==='all'?['receipt','payment']:[kind],out=[];
  for(const k of kinds){out.push(...CASH_KINDS[k].map(r=>({value:r,label:REASONS[r]})));
    for(const sp of spaces)for(const cat of sp.data?.cashCategories||[])if(cat.kind===k&&!out.some(x=>x.value==='cat:'+cat.id))out.push({value:'cat:'+cat.id,label:cat.name})}
  return out;
}
export function consolidate(spaces,from,to){
  const groups=new Map(),vouchers=[];
  for(const space of spaces){
    const s=space.data||{},accounts=s.cashAccounts||[],entries=s.cashEntries||[];
    for(const a of accounts){
      // Quỹ cũ của kho hàng (trước khi dùng sổ quỹ chung): bỏ qua khi chưa từng có tiền.
      if(space.id!==COMMON&&spaces.some(x=>x.id===COMMON)&&!Number(a.openingBalance||0)&&!entries.some(e=>e.accountId===a.id))continue;
      const key=accountKey(a);
      if(!groups.has(key))groups.set(key,{key,type:a.type==='bank'?'bank':'cash',label:a.type==='bank'?`${a.name}${a.bank?' · '+a.bank:''}${a.accountNumber?' · '+a.accountNumber:''}`:'Tiền mặt',rows:[],days:new Map()});
      const g=groups.get(key),mine=entries.filter(e=>e.accountId===a.id);
      const opening=Number(a.openingBalance||0)+mine.filter(e=>e.date<from).reduce((n,e)=>n+Number(e.amount),0);
      const period=mine.filter(e=>e.date>=from&&e.date<=to);
      const receipts=period.filter(e=>e.amount>0).reduce((n,e)=>n+Number(e.amount),0),payments=-period.filter(e=>e.amount<0).reduce((n,e)=>n+Number(e.amount),0);
      g.rows.push({space:space.id===COMMON?'Cả xưởng':space.name,spaceId:space.id,account:a.name,opening,receipts,payments,closing:opening+receipts-payments});
      for(const e of period){const d=g.days.get(e.date)||{date:e.date,receipts:0,payments:0};if(e.amount>0)d.receipts+=Number(e.amount);else d.payments-=Number(e.amount);g.days.set(e.date,d)}
    }
    const keyOf=new Map(accounts.map(a=>[a.id,accountKey(a)])),nameOf=new Map(accounts.map(a=>[a.id,a.name]));
    for(const v of s.cashVouchers||[])if(v.date>=from&&v.date<=to)vouchers.push({...v,space:space.id===COMMON?khoName(khoOf(v,COMMON)):space.name,spaceId:space.id,group:keyOf.get(v.accountId)||'',accountName:nameOf.get(v.accountId)||'',counterName:nameOf.get(v.counterAccountId)||'',customer:(s.customers||[]).find(c=>c.id===v.customerId)?.name||''});
  }
  const list=[...groups.values()].map(g=>{
    const total=k=>g.rows.reduce((n,r)=>n+r[k],0);
    let run=total('opening');
    const days=[...g.days.values()].sort((a,b)=>a.date.localeCompare(b.date)).map(d=>{const row={...d,opening:run,closing:run+d.receipts-d.payments};run=row.closing;return row});
    return {...g,opening:total('opening'),receipts:total('receipts'),payments:total('payments'),closing:total('closing'),days};
  }).sort((a,b)=>(a.type==='cash'?0:1)-(b.type==='cash'?0:1)||a.label.localeCompare(b.label,'vi'));
  vouchers.sort((a,b)=>b.date.localeCompare(a.date)||String(b.no).localeCompare(String(a.no)));
  return {groups:list,vouchers};
}

// Body of the consolidated cashbook (popup and page share it). ui = {from, to, selected}.
function cashAllBody(spaces,ui,note){
    const {groups,vouchers}=consolidate(spaces,ui.from,ui.to),sum=(xs,k)=>xs.reduce((n,g)=>n+g[k],0),selected=ui.selected;
    const cash=groups.filter(g=>g.type==='cash'),bank=groups.filter(g=>g.type==='bank');
    // Lọc phiếu: quỹ (tab), phiếu thu / chi, loại thu / chi.
    ui.kind??='all';ui.type??='';
    const types=typeChoices(spaces,ui.kind);if(ui.type&&!types.some(t=>t.value===ui.type))ui.type='';
    const shown=vouchers.filter(v=>(selected==='all'||v.group===selected)&&(ui.kind==='all'||v.kind===ui.kind)&&(!ui.type||typeValue(v)===ui.type)&&(!ui.acct||(ui.acct==='yes')===inKQ(v))),focus=groups.find(g=>g.key===selected);
    ui._shown=shown;const sumIn=shown.filter(v=>v.kind==='receipt'&&v.status!=='cancelled').reduce((n,v)=>n+Number(v.amount||0),0),sumOut=shown.filter(v=>v.kind==='payment'&&v.status!=='cancelled').reduce((n,v)=>n+Number(v.amount||0),0);
    const named=spaces.filter(s=>s.id!==COMMON);
    return `<p class="cash-all-note">${named.length&&named.length<spaces.length?'Cả xưởng ('+named.map(s=>esc(s.name)).join(', ')+'). ':`Gộp ${spaces.length} kho: ${spaces.map(s=>esc(s.name)).join(', ')}. `}${note}</p>
<div class="filters"><label>Từ ngày <input type="date" data-all-from value="${ui.from}"></label><label>Đến ngày <input type="date" data-all-to value="${ui.to}"></label><button class="btn outline" data-all-month>Tháng này</button><button class="btn primary" data-all-apply>Xem</button><button class="btn outline" data-all-export>Xuất Excel</button></div>
<div class="overview-cards"><article><span>Tiền mặt (cuối kỳ)</span><strong>${fmt(sum(cash,'closing'))} ₫</strong></article><article><span>Ngân hàng (cuối kỳ)</span><strong>${fmt(sum(bank,'closing'))} ₫</strong></article><article><span>Thu / Chi trong kỳ</span><strong>${fmt(sum(groups,'receipts'))} / ${fmt(sum(groups,'payments'))}</strong></article><article><span>Tổng tiền cuối kỳ</span><strong>${fmt(sum(groups,'closing'))} ₫</strong></article></div>
<h3>Theo quỹ / tài khoản</h3><div class="commerce-table"><table class="data-table cash-all-table" id="cash-all-summary"><thead><tr><th>Quỹ / tài khoản</th><th>Kho</th><th class="money">Tồn đầu</th><th class="money">Thu</th><th class="money">Chi</th><th class="money">Tồn cuối</th></tr></thead><tbody>${groups.map(g=>`<tr class="product-total-row"><td><button type="button" class="link-btn" data-all-group="${esc(g.key)}">${esc(g.label)}</button></td><td>${g.rows.length>1?`${g.rows.length} kho`:esc(g.rows[0].space)}</td><td class="money">${fmt(g.opening)}</td><td class="money paid">${g.receipts?'+'+fmt(g.receipts):'—'}</td><td class="money debt">${g.payments?'−'+fmt(g.payments):'—'}</td><td class="money"><strong>${fmt(g.closing)}</strong></td></tr>${g.rows.length>1?g.rows.map(r=>`<tr class="pallet-row"><td>↳ ${esc(r.space)}<small>${esc(r.account)}</small></td><td>${esc(r.space)}</td><td class="money">${fmt(r.opening)}</td><td class="money paid">${r.receipts?'+'+fmt(r.receipts):'—'}</td><td class="money debt">${r.payments?'−'+fmt(r.payments):'—'}</td><td class="money">${fmt(r.closing)}</td></tr>`).join(''):''}`).join('')||'<tr><td colspan="6">Chưa có quỹ hoặc tài khoản.</td></tr>'}<tr class="cash-all-total"><td><b>Tổng cộng</b></td><td></td><td class="money"><b>${fmt(sum(groups,'opening'))}</b></td><td class="money paid"><b>${sum(groups,'receipts')?'+'+fmt(sum(groups,'receipts')):'—'}</b></td><td class="money debt"><b>${sum(groups,'payments')?'−'+fmt(sum(groups,'payments')):'—'}</b></td><td class="money"><b>${fmt(sum(groups,'closing'))}</b></td></tr></tbody></table></div>
<div class="cash-tabs cash-all-tabs"><button type="button" class="btn mini outline ${selected==='all'?'active':''}" data-all-group="all">Tất cả</button>${groups.map(g=>`<button type="button" class="btn mini outline ${selected===g.key?'active':''}" data-all-group="${esc(g.key)}">${esc(g.type==='cash'?'Tiền mặt':g.label.split(' · ')[0])}</button>`).join('')}</div>
${focus?`<h3>Số dư theo ngày · ${esc(focus.label)} <small>(chỉ ngày có thu chi)</small></h3><div class="commerce-table"><table class="data-table cash-daily-table"><thead><tr><th>Ngày</th><th class="money">Tồn đầu</th><th class="money">Thu</th><th class="money">Chi</th><th class="money">Tồn cuối</th></tr></thead><tbody>${focus.days.map(d=>`<tr><td>${dmy(d.date)}</td><td class="money">${fmt(d.opening)}</td><td class="money paid">${d.receipts?'+'+fmt(d.receipts):'—'}</td><td class="money debt">${d.payments?'−'+fmt(d.payments):'—'}</td><td class="money"><strong>${fmt(d.closing)}</strong></td></tr>`).join('')||'<tr><td colspan="5">Không có thu chi trong khoảng ngày này.</td></tr>'}</tbody></table></div>`:''}
<div class="cash-list-head"><h3>Phiếu thu / chi (${fmt(shown.length)})<small>thu ${fmt(sumIn)} · chi ${fmt(sumOut)}</small></h3><div class="cash-list-filter"><div class="seg" role="group" aria-label="Loại phiếu">${[['all','Tất cả'],['receipt','Phiếu thu'],['payment','Phiếu chi']].map(([k,t])=>`<button type="button" class="${ui.kind===k?'on':''}" data-all-kind="${k}">${t}</button>`).join('')}</div><select data-all-type aria-label="Loại thu / chi"><option value="">${ui.kind==='receipt'?'Mọi loại thu':ui.kind==='payment'?'Mọi loại chi':'Mọi loại thu / chi'}</option>${types.map(t=>`<option value="${esc(t.value)}" ${t.value===ui.type?'selected':''}>${esc(t.label)}</option>`).join('')}</select><select data-all-acct aria-label="Hạch toán KQKD">${[['','Hạch toán: tất cả'],['yes','Có hạch toán KQKD'],['no','Không hạch toán']].map(([k,t])=>`<option value="${k}" ${(ui.acct||'')===k?'selected':''}>${t}</option>`).join('')}</select></div></div>
<div class="commerce-table"><table class="data-table cash-voucher-table" id="cash-all-vouchers"><thead><tr><th>Thời gian</th><th>Kho</th><th>Số phiếu</th><th>Loại thu / chi</th><th>Người nộp / nhận</th><th>Quỹ / TK</th><th class="money">Số tiền</th></tr></thead><tbody>${shown.map(v=>`<tr class="${v.status==='cancelled'?'voucher-cancelled':''}"><td>${dmy(v.date)}${hhmm(v)?' '+hhmm(v):''}</td><td>${esc(v.space)}</td><td><button type="button" class="link-btn" data-all-voucher="${esc(v.spaceId)}|${esc(v.id)}"><b>${esc(v.no)}</b></button>${v.status==='cancelled'?' <span class="chip cancelled-badge">Đã huỷ</span>':''}</td><td>${esc(reasonLabel(v))}${inKQ(v)?' <span class="chip kq-chip" title="Hạch toán vào kết quả hoạt động kinh doanh">KQKD</span>':''}${v.note?`<small>${esc(v.note)}</small>`:''}</td><td>${esc(v.customer||v.party||'')}</td><td>${esc(v.accountName)}${v.counterName?` ↔ ${esc(v.counterName)}`:''}</td><td class="money ${v.kind==='receipt'?'paid':'debt'}">${v.kind==='receipt'?'+':'−'}${fmt(v.amount)}</td></tr>`).join('')||'<tr><td colspan="7">Không có phiếu phù hợp trong khoảng ngày này.</td></tr>'}</tbody></table></div>`;
}
function bindCashAll(root,c,ui,redraw,spaces=[]){
    const q=sel=>root.querySelector(sel);
    // Bấm số phiếu: xem chi tiết; Huỷ / Xoá ghi thẳng vào kho chứa phiếu.
    root.querySelectorAll('[data-all-voucher]').forEach(b=>b.onclick=()=>{const [sid,id]=b.dataset.allVoucher.split('|'),sp=spaces.find(x=>x.id===sid);if(sp?.data)recordPopup(sp.data,id,{readonly:c.readonly,...cashActions(c,sid,()=>redraw(true))})});
    q('[data-all-apply]').onclick=()=>{const f=q('[data-all-from]').value,t=q('[data-all-to]').value;if(!f||!t||f>t)return c.toast('Khoảng ngày không hợp lệ');ui.from=f;ui.to=t;redraw()};
    q('[data-all-month]').onclick=()=>{ui.from=c.now().slice(0,8)+'01';ui.to=c.now();redraw()};
    root.querySelectorAll('[data-all-kind]').forEach(b=>b.onclick=()=>{ui.kind=b.dataset.allKind;redraw()});
    q('[data-all-type]')?.addEventListener('change',e=>{ui.type=e.target.value;redraw()});
    q('[data-all-acct]')?.addEventListener('change',e=>{ui.acct=e.target.value;redraw()});
    root.querySelectorAll('[data-all-group]').forEach(b=>b.onclick=()=>{ui.selected=ui.selected===b.dataset.allGroup&&b.dataset.allGroup!=='all'?'all':b.dataset.allGroup;redraw()});
    // Xuất Excel có định dạng (cash-export.js): phiếu theo bộ lọc đang chọn, cuối bảng quỹ đầu kỳ / tổng thu / tổng chi / tồn quỹ.
    q('[data-all-export]').onclick=async e=>{const b=e.currentTarget;b.disabled=true;try{
      const {groups}=consolidate(spaces,ui.from,ui.to),sel=ui.selected==='all'?groups:groups.filter(g=>g.key===ui.selected);
      const kind={receipt:'Phiếu thu',payment:'Phiếu chi'}[ui.kind]||'',acct={yes:'Có hạch toán KQKD',no:'Không hạch toán'}[ui.acct]||'',type=ui.type?typeChoices(spaces,ui.kind).find(t=>t.value===ui.type)?.label||'':'';
      await exportCashbook({from:ui.from,to:ui.to,groups,selected:sel,fundLabel:ui.selected==='all'?'':sel[0]?.label||'',filterLabel:[kind,type,acct].filter(Boolean).join(' · '),
        vouchers:(ui._shown||[]).map(v=>({...v,typeLabel:reasonLabel(v)}))})}
      catch(err){c.toast(err.message)}finally{b.disabled=false}};
}

export async function openConsolidatedCashbook(c){
  const m=modal('Sổ quỹ tổng hợp · tất cả kho');m.root.querySelector('.commerce-dialog').classList.add('cash-all-dialog');
  const ui={from:c.now().slice(0,8)+'01',to:c.now(),selected:'all'};let spaces=null;
  const draw=async(reload)=>{if(reload===true)try{spaces=await c.loadAllSpaces()}catch{}m.body.innerHTML=cashAllBody(spaces,ui,'Chỉ xem – muốn lập hoặc sửa phiếu, vào Sổ quỹ của từng kho.');bindCashAll(m.body,c,ui,draw,spaces)};
  m.body.innerHTML='<p>Đang tải số liệu các kho…</p>';
  try{spaces=await c.loadAllSpaces()}catch(error){m.body.innerHTML=`<p class="cloud-error">Không tải được số liệu các kho: ${esc(error.message)}</p>`;return}
  draw();
}

// Trang Sổ quỹ mặc định: gộp tất cả kho. Lập / sửa phiếu ở tab của kho đang mở.
const pageUi={from:'',to:'',selected:'all'};
export function cashAllPage(c){
  if(!pageUi.from){pageUi.from=c.now().slice(0,8)+'01';pageUi.to=c.now()}
  const e=spacesFor('cashbook',c),spaces=liveSpaces(e,c);
  const common=useCommonCash(c);
  const body=e.error?`<p class="cloud-error">Không tải được số liệu các kho: ${esc(e.error)}</p>`:spaces?cashAllBody(spaces,pageUi,common?'Một sổ quỹ chung cho cả xưởng: phiếu thu chi lập ở đây, tiền thu trên hoá đơn của mọi kho cũng ghi vào đây. Bấm số phiếu để xem, sửa, huỷ.':'Lập hoặc sửa phiếu ở tab "Lập / sửa phiếu" (ghi vào kho đang mở: '+esc(c.name)+'). Muốn ghi cho kho khác, đổi kho ở góc trên.'):'<p>Đang tải số liệu các kho…</p>';
  const actions=common?(c.readonly?'<button type="button" class="btn outline" data-common-accounts>Quỹ & tài khoản</button>':`<button type="button" class="btn outline" data-common-accounts>Quỹ & tài khoản</button><button type="button" class="btn outline" data-common-new="payment" aria-haspopup="menu">＋ Phiếu chi ▾</button><button type="button" class="btn primary" data-common-new="receipt" aria-haspopup="menu">＋ Phiếu thu ▾</button>`):cashModeTabs('all',c.name,c.readonly);
  return `<section class="page cash-all-page"><div class="page-head"><div><h1>Sổ quỹ</h1><p>${common?'Sổ quỹ chung của cả xưởng · tiền mặt và tài khoản ngân hàng':'Tiền mặt và tài khoản ngân hàng của tất cả kho'}</p></div><div class="page-actions">${actions}</div></div><div id="cash-all-root">${body}</div></section>`;
}
export function bindCashAllPage(c){
  // "＋ Phiếu thu" / "＋ Phiếu chi": mẫu nhiều phiếu một lần (cash-lines.js). Sửa một phiếu: openCashForm.
  document.querySelectorAll('[data-common-new]').forEach(b=>b.onclick=()=>openCashMenu(c,b.dataset.commonNew,b));
  document.querySelector('[data-kv-cash-import]')?.addEventListener('click',()=>openKvCashImport(c));
  document.querySelector('[data-common-accounts]')?.addEventListener('click',()=>openCommonAccounts(c));
  const root=document.querySelector('#cash-all-root');if(!root||!root.querySelector('[data-all-apply]'))return;
  bindCashAll(root,c,pageUi,()=>c.render(),liveSpaces(spacesFor('cashbook',c),c)||[]);
}
// Tabs shown on both cashbook views.
export function cashModeTabs(mode,name,readonly){
  return `<div class="cash-mode-tabs" role="tablist"><button type="button" class="btn ${mode==='all'?'primary':'outline'}" data-cash-mode="all">Tất cả kho</button><button type="button" class="btn ${mode==='local'?'primary':'outline'}" data-cash-mode="local">${readonly?'Sổ quỹ':'Lập / sửa phiếu'} · ${esc(name||'kho đang mở')}</button></div>`;
}
