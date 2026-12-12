// Dự báo & cảnh báo (chỉ đọc, không ghi gì):
//  1. Nhóm sản xuất: số ngày cần để bán hết một mẻ (mặc định 2.000 tờ) theo tốc độ bán TB 6 / 3 / 1 tháng.
//     Nhóm I < 15 ngày · Nhóm II 15–30 ngày · Nhóm III > 30 ngày (gồm cả mã không bán trong kỳ).
//  2. Khách có dấu hiệu ngừng mua: khách mua đều một mã (≥ 3 ngày mua trong 365 ngày) mà đã quá
//     30 / 45 / 60 ngày (mã nhóm I / II / III) chưa mua lại.
//  3. Dòng tiền dự kiến 15 / 30 ngày: tồn quỹ hiện tại + thu − chi theo tốc độ bình quân 90 ngày qua
//     (bỏ phiếu chuyển tiền giữa các quỹ, phiếu đã huỷ).
import {modal} from './compact-ui.js';
import {consolidate} from './cash-consolidated.js';
import {consolidateDebt} from './debt-consolidated.js';
import {supplierAllRows} from './supplier-debt.js';
import {palletLedger} from './warehouse.js';
import {exportableTable} from './table-tools.js';

const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const NF=new Intl.NumberFormat('vi-VN'),fmt=n=>NF.format(Math.round(Number(n||0)));
const fmt1=n=>new Intl.NumberFormat('vi-VN',{maximumFractionDigits:1}).format(Number(n||0));
const DAY=864e5,iso=t=>new Date(t).toISOString().slice(0,10),dmy=s=>s?`${s.slice(8,10)}/${s.slice(5,7)}/${s.slice(0,4)}`:'';
const ms=d=>Date.parse(d+'T00:00:00Z');
const daysBetween=(a,b)=>Math.round((ms(b)-ms(a))/DAY);
export const WINDOWS=[[180,'6 tháng'],[90,'3 tháng'],[30,'1 tháng']];
export const GROUPS={I:{label:'Nhóm I',hint:'< 15 ngày',churn:30},II:{label:'Nhóm II',hint:'15–30 ngày',churn:45},III:{label:'Nhóm III',hint:'> 30 ngày / không bán',churn:60}};
export const groupOf=days=>days==null||!Number.isFinite(days)?'III':days<15?'I':days<=30?'II':'III';

// Bán hàng theo mã + khách (đơn không huỷ, trừ hàng khách trả). mã đã gộp tính vào mã chính.
function salesIndex(s){
  const main=new Map();for(const p of s.products||[]){main.set(p.id,p.id);for(const m of p.mergedIds||[])main.set(m,p.id)}
  const out=[];const pid=id=>main.get(id)||id;
  for(const o of s.orders||[])if(o.status!=='cancelled'&&!o.deleted)for(const l of o.lines||[]){const q=Number(l.qty||0);if(q)out.push({pid:pid(l.productId),cid:o.customerId||'',date:o.date,qty:q})}
  for(const d of s.inventoryDocs||[])if((d.returnOrderId||d.returnSource)&&d.status!=='cancelled'&&d.type==='receipt')for(const l of d.lines||[]){const q=Number(l.qty||0);if(q)out.push({pid:pid(l.productId),cid:d.customerId||'',date:d.date,qty:-q,ret:true})}
  return out;
}
// Tồn kho hiện tại (nhập − xuất − bán, đơn giản theo chứng từ đã ghi sổ).
function stockOf(s,stock,today){const m=new Map();if(!stock)return m;for(const p of s.products||[])if(p.trackStock!==false&&p.kind!=='service'){let n=0;for(const v of palletLedger(s,p,today).balances.values())n+=v;m.set(p.id,Math.round(n*1000)/1000)}return m}

export function productionGroups(s,today,{batch=2000,basis=90,stock}={}){
  const sales=salesIndex(s),first=new Map(),qty=new Map();
  for(const x of sales){if(x.ret)continue;if(!first.has(x.pid)||x.date<first.get(x.pid))first.set(x.pid,x.date)}
  for(const x of sales){const age=daysBetween(x.date,today);if(age<0)continue;const q=qty.get(x.pid)||{};for(const [w] of WINDOWS)if(age<w)q[w]=(q[w]||0)+x.qty;qty.set(x.pid,q)}
  const stocks=stockOf(s,stock,today);
  return (s.products||[]).filter(p=>p.kind!=='service'&&p.trackStock!==false&&!p.discontinued).map(p=>{
    const q=qty.get(p.id)||{},f=first.get(p.id),cols={};
    for(const [w] of WINDOWS){
      // Mã mới bán chưa đủ kỳ: chia cho số ngày từ lần bán đầu (ít nhất 7 ngày) để không bị thấp giả.
      const span=f?Math.max(7,Math.min(w,daysBetween(f,today)+1)):w,sold=Math.max(0,q[w]||0),rate=sold/span;
      cols[w]={sold,rate,days:rate>0?batch/rate:null}}
    const rate=cols[basis].rate,st=stocks.has(p.id)?stocks.get(p.id):null;
    const trend=cols[30].rate&&cols[180].rate?cols[30].rate/cols[180].rate:null;
    return {p,cols,group:groupOf(cols[basis].days),stock:st,cover:st!=null&&rate>0?Math.max(0,st)/rate:null,trend};
  }).sort((a,b)=>a.group.localeCompare(b.group)||(a.cols[basis].days??1e12)-(b.cols[basis].days??1e12)||String(a.p.code).localeCompare(String(b.p.code),'vi',{numeric:true}));
}

export function churnAlerts(s,today,groups){
  const gOf=new Map(groups.map(r=>[r.p.id,r.group])),cust=new Map((s.customers||[]).map(c=>[c.id,c]));
  const since=iso(ms(today)-364*DAY),by=new Map(),lastAny=new Map();
  for(const x of salesIndex(s)){if(x.ret||!x.cid)continue;if(!lastAny.has(x.cid)||x.date>lastAny.get(x.cid))lastAny.set(x.cid,x.date);
    if(x.date<since||x.date>today||!gOf.has(x.pid))continue;const k=x.cid+'|'+x.pid;let r=by.get(k);if(!r){r={cid:x.cid,pid:x.pid,days:new Set(),qty:0};by.set(k,r)}r.days.add(x.date);r.qty+=x.qty}
  const prod=new Map((s.products||[]).map(p=>[p.id,p])),out=[];
  for(const r of by.values()){if(r.days.size<3)continue;const ds=[...r.days].sort(),last=ds.at(-1),gap=daysBetween(last,today),g=gOf.get(r.pid),lim=GROUPS[g].churn;
    if(gap<=lim)continue;const c=cust.get(r.cid);if(!c)continue;
    const avg=ds.length>1?daysBetween(ds[0],last)/(ds.length-1):null;
    out.push({c,p:prod.get(r.pid),group:g,last,gap,limit:lim,times:ds.length,qty:r.qty,avg,lastAny:lastAny.get(r.cid)||''})}
  return out.sort((a,b)=>a.group.localeCompare(b.group)||b.qty-a.qty);
}

const ADJ=/khớp|đối chiếu|điều chỉnh|chênh lệch|số dư đầu|đầu kỳ/i;
export function cashForecast(spaces,today,{look=90}={}){
  const funds=consolidate(spaces,'0000-01-01',today);const balance=funds.groups.reduce((n,g)=>n+g.closing,0);
  const from=iso(ms(today)-(look-1)*DAY),inc=new Map(),out=new Map();let tin=0,tout=0;const adj={n:0,amt:0};
  const from30=iso(ms(today)-29*DAY);let in30=0,out30=0;
  for(const sp of spaces)for(const v of sp.data?.cashVouchers||[]){
    if(v.status==='cancelled'||v.date<from||v.date>today||/^transfer/.test(v.reason||''))continue;
    // Phiếu khớp sổ / điều chỉnh số dư (không phải tiền thật thu chi) không dùng để dự báo; đếm riêng để ghi chú.
    if(ADJ.test(`${v.category||''} ${v.note||''}`)&&!['customer','supplier'].includes(v.reason)){adj.n++;adj.amt+=Number(v.amount||0);continue}
    const a=Number(v.amount||0),label=v.category||({customer:'Thu của khách',other_income:'Thu nhập khác',supplier:'Trả nhà cung cấp',other_expense:'Chi phí khác'})[v.reason]||v.reason||'Khác';
    if(v.kind==='receipt'){tin+=a;inc.set(label,(inc.get(label)||0)+a);if(v.date>=from30)in30+=a}else if(v.kind==='payment'){tout+=a;out.set(label,(out.get(label)||0)+a);if(v.date>=from30)out30+=a}}
  const rin=tin/look,rout=tout/look;
  const debt=consolidateDebt(spaces,today,today),receivable=debt.rows.reduce((n,r)=>n+Math.max(0,r.closing),0);
  let payable=0;try{payable=supplierAllRows(spaces).reduce((n,r)=>n+Math.max(0,r.closing),0)}catch{}
  const horizon=n=>({n,in:rin*n,out:rout*n,end:balance+rin*n-rout*n});
  return {balance,rin,rout,in30,out30,look,receivable,payable,h:[horizon(15),horizon(30)],inc:[...inc].sort((a,b)=>b[1]-a[1]),out:[...out].sort((a,b)=>b[1]-a[1]),from,adj};
}

// ---------- giao diện ----------
const ui={tab:'groups',batch:2000,basis:90,group:'all'};
let countCache=null;
export function churnCount(s,today){const k=[s.orders?.length,s.inventoryDocs?.length,s.customers?.length,today].join('|');if(countCache?.k===k&&countCache.s===s.orders)return countCache.n;
  let n=0;try{n=new Set(churnAlerts(s,today,productionGroups(s,today,{})).map(x=>x.c.id)).size}catch{}countCache={k,s:s.orders,n};return n}

export function openForecast(c,tab){
  if(tab)ui.tab=tab;
  const m=modal('Dự báo & cảnh báo');m.root.querySelector('.commerce-dialog').classList.add('forecast-dialog');
  const today=c.now?c.now():new Date().toLocaleDateString('en-CA');let spaces=null,cashErr='';
  const tabs=()=>`<div class="fc-tabs">${[['groups','Nhóm sản xuất'],['churn','Khách ngừng mua'],['cash','Dòng tiền dự kiến']].map(([k,l])=>`<button type="button" class="btn ${ui.tab===k?'primary':'outline'}" data-fc-tab="${k}">${l}</button>`).join('')}</div>`;
  const draw=()=>{const s=c.getState(),groups=productionGroups(s,today,{batch:ui.batch,basis:ui.basis,stock:true});let html=tabs();
    if(ui.tab==='groups'){
      const counts={I:0,II:0,III:0};groups.forEach(r=>counts[r.group]++);
      const list=groups.filter(r=>ui.group==='all'||r.group===ui.group);
      html+=`<p class="fc-note">Số ngày để bán hết <b>${fmt(ui.batch)}</b> ${esc(groups[0]?.p.unit||'tờ')} theo tốc độ bán trung bình (bán − khách trả) · ${esc(c.name||'')} · tính đến ${dmy(today)}. Xếp nhóm theo cột <b>${WINDOWS.find(w=>w[0]===ui.basis)[1]}</b>: <b>I</b> &lt; 15 ngày · <b>II</b> 15–30 ngày · <b>III</b> &gt; 30 ngày hoặc không bán.</p>
      <div class="filters"><label>Số lượng một mẻ<input type="number" min="1" step="100" data-fc="batch" value="${ui.batch}"></label><label>Xếp nhóm theo<select data-fc="basis">${WINDOWS.map(([w,l])=>`<option value="${w}" ${w===ui.basis?'selected':''}>TB ${l}</option>`).join('')}</select></label>
      <div class="fc-chips">${[['all',`Tất cả (${groups.length})`],...Object.entries(GROUPS).map(([k,g])=>[k,`${g.label} · ${g.hint} (${counts[k]})`])].map(([k,l])=>`<button type="button" class="chip-btn ${ui.group===k?'on':''} ${k!=='all'?'g-'+k:''}" data-fc-group="${k}">${l}</button>`).join('')}</div>
      <button type="button" class="btn outline" data-fc-export>Xuất Excel</button></div>
      <div class="commerce-table"><table class="data-table fc-table" id="fc-groups"><thead><tr><th>Nhóm</th><th>Mã hàng</th><th>Tên hàng</th><th class="money">Tồn kho</th>${WINDOWS.map(([w,l])=>`<th class="money ${w===ui.basis?'fc-basis':''}">Ngày bán hết ${fmt(ui.batch)} · TB ${l}</th>`).join('')}<th class="money">Bán TB/ngày (${WINDOWS.find(w=>w[0]===ui.basis)[1]})</th><th class="money">Tồn đủ bán (ngày)</th><th>Xu hướng 1T so với 6T</th></tr></thead><tbody>
      ${list.map(r=>`<tr class="g-row-${r.group}"><td><span class="g-badge g-${r.group}">${r.group}</span></td><td><b>${esc(r.p.code)}</b></td><td>${esc(r.p.name)}</td><td class="money">${r.stock==null?'—':fmt(r.stock)}</td>${WINDOWS.map(([w])=>`<td class="money ${w===ui.basis?'fc-basis':''}">${r.cols[w].days==null?'<span class="muted">không bán</span>':fmt1(r.cols[w].days)}</td>`).join('')}<td class="money">${fmt1(r.cols[ui.basis].rate)}</td><td class="money">${r.cover==null?'—':fmt(r.cover)}</td><td>${r.trend==null?'—':r.trend>=1.25?'<span class="up">▲ bán nhanh lên</span>':r.trend<=0.8?'<span class="down">▼ chậm lại</span>':'≈ ổn định'}</td></tr>`).join('')||'<tr><td colspan="10">Không có mã hàng.</td></tr>'}</tbody></table></div>
      <p class="fc-note muted">Mã mới bán chưa đủ kỳ thì chia cho số ngày từ lần bán đầu (ít nhất 7 ngày). Chỉ tính đơn trong app của kho đang mở; mã ngừng kinh doanh và dịch vụ không tính.</p>`;
    }else if(ui.tab==='churn'){
      const list=churnAlerts(s,today,productionGroups(s,today,{basis:ui.basis,batch:ui.batch,stock:true}));const n=new Set(list.map(x=>x.c.id)).size;
      html+=`<p class="fc-note">Khách mua đều một mã (≥ 3 ngày mua trong 365 ngày qua) nhưng đã lâu chưa mua lại: mã <b>nhóm I</b> quá 30 ngày · <b>nhóm II</b> quá 45 ngày · <b>nhóm III</b> quá 60 ngày (nhóm theo TB ${WINDOWS.find(w=>w[0]===ui.basis)[1]}). ${esc(c.name||'')} · ${dmy(today)}.</p>
      <div class="filters"><b>${fmt(n)} khách · ${fmt(list.length)} mã</b><button type="button" class="btn outline" data-fc-export>Xuất Excel</button></div>
      <div class="commerce-table"><table class="data-table fc-table" id="fc-churn"><thead><tr><th>Khách hàng</th><th>Mã hàng</th><th>Nhóm</th><th>Lần mua cuối mã này</th><th class="money">Số ngày chưa mua</th><th class="money">Ngưỡng</th><th class="money">Chu kỳ mua TB (ngày)</th><th class="money">Số lần mua (365 ngày)</th><th class="money">SL (365 ngày)</th><th>Mua gần nhất (mọi mã)</th></tr></thead><tbody>
      ${list.map(x=>`<tr><td><b>${esc(x.c.name)}</b><small class="muted"> ${esc(x.c.code||'')}</small></td><td>${esc(x.p?.code||'')}</td><td><span class="g-badge g-${x.group}">${x.group}</span></td><td>${dmy(x.last)}</td><td class="money ${x.gap>x.limit*2?'down':''}">${fmt(x.gap)}</td><td class="money">${x.limit}</td><td class="money">${x.avg==null?'—':fmt1(x.avg)}</td><td class="money">${x.times}</td><td class="money">${fmt(x.qty)}</td><td>${x.lastAny&&x.lastAny>x.last?`${dmy(x.lastAny)} <small class="muted">(vẫn mua mã khác)</small>`:dmy(x.lastAny)}</td></tr>`).join('')||'<tr><td colspan="10">Không có khách nào có dấu hiệu ngừng mua.</td></tr>'}</tbody></table></div>`;
    }else{
      if(!spaces&&!cashErr){html+='<p>Đang tải số liệu sổ quỹ các kho…</p>';c.loadAllSpaces?c.loadAllSpaces().then(x=>{spaces=x;if(m.root.isConnected)draw()},e=>{cashErr=e.message||String(e);if(m.root.isConnected)draw()}):(cashErr='Không đọc được số liệu các kho.')}
      else if(cashErr)html+=`<p class="cloud-error">Không tải được số liệu: ${esc(cashErr)}</p>`;
      else{const f=cashForecast(spaces,today);
        html+=`<p class="fc-note">Ước tính theo tốc độ thu / chi bình quân <b>${f.look} ngày qua</b> (${dmy(f.from)} – ${dmy(today)}), mọi kho và sổ quỹ chung; bỏ phiếu chuyển tiền giữa các quỹ, phiếu đã huỷ${f.adj.n?` và <b>${f.adj.n} phiếu khớp sổ / điều chỉnh</b> (${fmt(f.adj.amt)} đ — không phải tiền thật thu chi)`:''}.</p>
        <div class="commerce-table"><table class="data-table fc-table" id="fc-cash"><thead><tr><th></th><th class="money">Hiện tại</th>${f.h.map(h=>`<th class="money">${h.n} ngày tới (đến ${dmy(iso(ms(today)+h.n*DAY))})</th>`).join('')}</tr></thead><tbody>
        <tr><td>Tồn quỹ (tiền mặt + ngân hàng)</td><td class="money">${fmt(f.balance)}</td>${f.h.map(()=>'<td></td>').join('')}</tr>
        <tr><td>+ Thu dự kiến <small class="muted">(${fmt(f.rin)}/ngày)</small></td><td></td>${f.h.map(h=>`<td class="money up">${fmt(h.in)}</td>`).join('')}</tr>
        <tr><td>− Chi dự kiến <small class="muted">(${fmt(f.rout)}/ngày)</small></td><td></td>${f.h.map(h=>`<td class="money down">${fmt(h.out)}</td>`).join('')}</tr>
        <tr class="fc-total"><td><b>Tồn quỹ dự kiến</b></td><td class="money"><b>${fmt(f.balance)}</b></td>${f.h.map(h=>`<td class="money ${h.end<0?'down':''}"><b>${fmt(h.end)}</b></td>`).join('')}</tr></tbody></table></div>
        <div class="fc-grid"><div><h3>Thu 90 ngày qua theo loại</h3>${f.inc.map(([k,v])=>`<p><span>${esc(k)}</span><b>${fmt(v)}</b></p>`).join('')||'<p class="muted">Không có</p>'}</div><div><h3>Chi 90 ngày qua theo loại</h3>${f.out.map(([k,v])=>`<p><span>${esc(k)}</span><b>${fmt(v)}</b></p>`).join('')||'<p class="muted">Không có</p>'}</div>
        <div><h3>Để đối chiếu</h3><p><span>Thu 30 ngày gần nhất</span><b>${fmt(f.in30)}</b></p><p><span>Chi 30 ngày gần nhất</span><b>${fmt(f.out30)}</b></p><p><span>Khách đang nợ (phải thu)</span><b>${fmt(f.receivable)}</b></p><p><span>Đang nợ nhà cung cấp (phải trả)</span><b>${fmt(f.payable)}</b></p></div></div>
        <p class="fc-note muted">Đây là ước tính theo nhịp thu chi gần đây, không biết trước hạn trả của từng khoản. Khoản lớn bất thường (mua máy, trả nợ lớn) trong 90 ngày qua sẽ làm lệch dự báo; nên xem thêm cột phải thu / phải trả.</p>`}
    }
    m.body.innerHTML=html;
    m.body.querySelectorAll('[data-fc-tab]').forEach(b=>b.onclick=()=>{ui.tab=b.dataset.fcTab;draw()});
    m.body.querySelectorAll('[data-fc-group]').forEach(b=>b.onclick=()=>{ui.group=b.dataset.fcGroup;draw()});
    m.body.querySelector('[data-fc="batch"]')?.addEventListener('change',e=>{ui.batch=Math.max(1,Number(e.target.value)||2000);draw()});
    m.body.querySelector('[data-fc="basis"]')?.addEventListener('change',e=>{ui.basis=Number(e.target.value);draw()});
    m.body.querySelector('[data-fc-export]')?.addEventListener('click',()=>{const t=m.body.querySelector('.fc-table');if(!window.XLSX||!t)return c.toast?.('Chưa tải được bộ xuất Excel');window.XLSX.writeFile(window.XLSX.utils.table_to_book(exportableTable(t)),ui.tab==='groups'?`Nhom-san-xuat-${today}.xlsx`:`Khach-ngung-mua-${today}.xlsx`)});
  };
  draw();
}
