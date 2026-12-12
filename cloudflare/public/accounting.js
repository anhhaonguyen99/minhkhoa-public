// Trang "Hạch toán kinh doanh" (chỉ admin, chỉ đọc): kết quả kinh doanh theo kỳ, cộng mọi kho.
//   Doanh thu bán hàng − giảm giá hoá đơn − hàng bán bị trả lại − chiết khấu thanh toán = Doanh thu thuần
//   − Giá vốn hàng bán (giá nhập bình quân gia quyền của mã hàng, từ các phiếu nhập mua đến hết kỳ)
//   = Lợi nhuận gộp + Thu nhập khác (phiếu thu có tích "Hạch toán KQKD", chiết khấu NCC)
//   − Chi phí (phiếu chi có tích "Hạch toán KQKD", theo loại chi) = Lợi nhuận thuần.
// Không ghi dữ liệu. Kỳ chạm vào phần đã chốt sổ thì đọc thêm kho lưu trữ (như trang Tổng quan).
import {esc} from './workspace-redesign.js';
import {spacesFor,liveSpaces} from './all-spaces.js';
import {consolidateDebt} from './debt-consolidated.js';
import {supplierAllRows} from './supplier-debt.js';
import {consolidate} from './cash-consolidated.js';
import {needsArchive,expandSpaces} from './report-archive.js';
import {isPurchase} from './purchase-doc.js';
import {KHO_LABEL} from './kho-tag.js';
import {manualCostLookup,openCostImport} from './cost-import.js';
import {palletLedger} from './warehouse.js';
const __h=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));


const NF=new Intl.NumberFormat('vi-VN'),fmt=n=>NF.format(Math.round(Number(n||0)));
const num=v=>Number(v||0);
const dmy=d=>/^\d{4}-\d{2}-\d{2}$/.test(String(d||''))?`${d.slice(8,10)}/${d.slice(5,7)}/${d.slice(0,4)}`:'';
const isReturn=d=>!!(d.returnOrderId||d.returnSource);
const SALES=['giay','nep','khac'],SHARED='chung';
const colName=k=>KHO_LABEL[k]||(k===SHARED?'Chung (không gắn kho)':k);
const pad=n=>String(n).padStart(2,'0'),lastDay=(y,m)=>new Date(Date.UTC(y,m,0)).getUTCDate();
// Kỳ xem: tháng / quý / năm chứa ngày `today`; back=1 là kỳ liền trước. Đến ngày = hết kỳ (kỳ hiện tại: hôm nay).
export function periodOf(kind,today,back=0){
  let y=Number(today.slice(0,4)),m=Number(today.slice(5,7));
  if(kind==='year'){y-=back;const to=back?`${y}-12-31`:today;return {from:`${y}-01-01`,to,label:`Năm ${y}`}}
  if(kind==='quarter'){let q=Math.ceil(m/3)-back;while(q<1){q+=4;y--}const m1=q*3-2,m3=q*3;return {from:`${y}-${pad(m1)}-01`,to:back?`${y}-${pad(m3)}-${pad(lastDay(y,m3))}`:today,label:`Quý ${q}/${y}`}}
  m-=back;while(m<1){m+=12;y--}return {from:`${y}-${pad(m)}-01`,to:back?`${y}-${pad(m)}-${pad(lastDay(y,m))}`:today,label:`Tháng ${m}/${y}`};
}
const KINDS=[['month','Tháng này','tháng trước'],['quarter','Quý này','quý trước'],['year','Năm này','năm trước'],['custom','Tuỳ chọn ngày','kỳ trước (cùng số ngày)']];
// Khoảng ngày tự chọn; back=1: khoảng liền trước cùng số ngày.
const addDays=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*864e5).toISOString().slice(0,10);
export function customPeriod(from,to,back=0){
  if(back){const len=Math.round((Date.parse(to)-Date.parse(from))/864e5)+1;to=addDays(from,-1);from=addDays(to,-(len-1))}
  return {from,to,label:from===to?dmy(from):`${dmy(from)} – ${dmy(to)}`};
}

// Tồn kho cuối ngày `to` của từng mã (cộng mọi pallet) theo sổ kho; nhớ theo (dữ liệu kho, ngày).
const stockMemo=new WeakMap();
export function stockAt(s,to){
  let m=stockMemo.get(s);if(!m){m=new Map();stockMemo.set(s,m)}
  if(m.has(to))return m.get(to);
  const out=new Map();
  for(const p of s.products||[]){if(p.deleted||p.trackStock===false)continue;
    let q=0;for(const v of palletLedger(s,p,to).balances.values())q+=v;q=Math.round(q*1000)/1000;if(q)out.set(p.id,q)}
  m.set(to,out);return out;
}

// Giá nhập bình quân của từng mã trong một kho: Σ(SL × giá nhập − giảm giá) / Σ SL của phiếu nhập mua đến hết ngày `to`.
// Mã chưa có phiếu nhập mua: lấy giá nhập gần nhất ghi trên phiếu nhập khác (tồn đầu, kiểm kê…), nếu có.
export function averageCosts(s,to){
  const sum=new Map(),last=new Map();
  for(const d of s.inventoryDocs||[]){
    if(d.type!=='receipt'||d.status==='cancelled'||d.status==='pending'||isReturn(d)||d.date>to)continue;
    const buy=isPurchase(d);
    for(const l of d.lines||[]){const q=num(l.qty),c=num(l.unitCost);if(!(q>0)||!(c>0))continue;
      if(buy){const x=sum.get(l.productId)||[0,0];x[0]+=q*c-num(l.discount);x[1]+=q;sum.set(l.productId,x)}
      else{const prev=last.get(l.productId);if(!prev||d.date>=prev[1])last.set(l.productId,[c,d.date])}}
  }
  const out=new Map();for(const [id,[m,q]] of sum)if(q>0)out.set(id,m/q);for(const [id,[c]] of last)if(!out.has(id))out.set(id,c);
  return out;
}

const LINES=[['gross','Doanh thu bán hàng'],['invDiscount','Giảm giá trên hoá đơn'],['returns','Hàng bán bị trả lại'],['payDiscount','Chiết khấu thanh toán cho khách'],['net','Doanh thu thuần',1],['cogs','Giá vốn hàng bán'],['grossProfit','Lợi nhuận gộp',1],['otherIncome','Thu nhập khác'],['expense','Chi phí'],['profit','Lợi nhuận thuần',2]];
const blank=()=>Object.fromEntries(LINES.map(([k])=>[k,0]));

// spaces: [{id, name, data}]. Trả về {cols:{kho:{…LINES}}, total, products:[…], expenses:[[loại, tiền]], incomes, missingCost, orders}.
export function profitAndLoss(spaces,from,to){
  const cols=new Map(),col=k=>{const key=SALES.includes(k)?k:SHARED;if(!cols.has(key))cols.set(key,blank());return cols.get(key)};
  const products=new Map(),expenses=new Map(),incomes=new Map(),missing=new Set();let orders=0;
  const inPeriod=d=>d.status!=='cancelled'&&d.date>=from&&d.date<=to,manual=manualCostLookup(spaces);
  // Thời điểm chứng từ (để tra giá vốn nhập tay theo khoảng áp dụng); không có giờ thì lấy 12:00 ngày chứng từ.
  const timeOf=d=>{const t=Date.parse(d.soldAt||d.createdAt||'');return Number.isNaN(t)?Date.parse(d.date+'T12:00:00+07:00'):t};
  let stockValue=0;const toMs=Date.parse(to+'T23:59:59+07:00');
  for(const sp of spaces){
    const s=sp.data||{},pmap=new Map((s.products||[]).map(p=>[p.id,p]));let costs=null;
    const costOf=pid=>{costs??=averageCosts(s,to);return costs.get(pid)};
    const row=(pid)=>{const p=pmap.get(pid),k=sp.id+'|'+pid;let r=products.get(k);if(!r){r={kho:sp.id,code:p?.code||'',name:p?.printName||p?.name||'',unit:p?.unit||'',service:p?.trackStock===false,qty:0,revenue:0,cogs:0,stock:0,stockValue:0};products.set(k,r)}return r};
    // Hàng tồn cuối kỳ: SL tồn theo sổ kho × giá vốn (nhập tay đang hiệu lực cuối kỳ, nếu không thì bình quân).
    if(SALES.includes(sp.id))for(const [pid,q] of stockAt(s,to)){const r=row(pid),cost=manual(sp.id,pid,toMs)??costOf(pid)??0;r.stock=q;r.stockValue=q*cost;stockValue+=q*cost}
    for(const o of s.orders||[]){
      if(!inPeriod(o))continue;orders++;const c=col(sp.id);
      const lines=o.lines||[],sub=lines.reduce((n,l)=>n+num(l.qty)*num(l.unitPrice),0),disc=Math.max(0,sub-num(o.total??sub));
      c.gross+=sub;c.invDiscount+=disc;
      const t=timeOf(o);for(const l of lines){const r=row(l.productId),q=num(l.qty),cost=manual(sp.id,l.productId,t)??costOf(l.productId);r.qty+=q;r.revenue+=q*num(l.unitPrice)*(sub?(sub-disc)/sub:1);
        if(cost===undefined){if(!r.service&&q)missing.add(sp.id+'|'+l.productId)}else{r.cogs+=q*cost;c.cogs+=q*cost}}
    }
    for(const d of s.inventoryDocs||[]){
      if(!isReturn(d)||!inPeriod(d))continue;const c=col(sp.id);c.returns+=num(d.creditAmount);
      const lines=d.lines||[],credits=lines.map(l=>l.creditAmount!==undefined?num(l.creditAmount):num(l.qty)*num(l.unitPrice??l.unitCost)),all=credits.reduce((a,b)=>a+b,0)||1;
      const t=timeOf(d);lines.forEach((l,i)=>{const r=row(l.productId),q=num(l.qty),cost=manual(sp.id,l.productId,t)??costOf(l.productId);r.qty-=q;r.revenue-=num(d.creditAmount)*credits[i]/all;if(cost!==undefined){r.cogs-=q*cost;c.cogs-=q*cost}});
    }
    for(const a of s.debtAdjustments||[])if(a.kind==='discount'&&inPeriod(a))col(a.kho||sp.id).payDiscount+=Math.abs(num(a.amount));
    for(const v of s.cashVouchers||[]){
      if(v.inResult!==true||!inPeriod(v))continue;const amt=num(v.amount),name=v.category||(v.reason==='other_income'?'Thu nhập khác':'Chi phí khác');
      if(v.reason==='other_income'){col(v.kho||sp.id).otherIncome+=amt;incomes.set(name,(incomes.get(name)||0)+amt)}
      else if(v.reason==='other_expense'){col(v.kho||sp.id).expense+=amt;expenses.set(name,(expenses.get(name)||0)+amt)}
    }
    for(const e of s.supplierEntries||[])if(e.type==='discount'&&inPeriod(e)){const amt=Math.abs(num(e.amount));col(e.kho||sp.id).otherIncome+=amt;incomes.set('Chiết khấu nhà cung cấp',(incomes.get('Chiết khấu nhà cung cấp')||0)+amt)}
  }
  const finish=c=>{c.net=c.gross-c.invDiscount-c.returns-c.payDiscount;c.grossProfit=c.net-c.cogs;c.profit=c.grossProfit+c.otherIncome-c.expense;return c};
  const order=[...SALES,SHARED].filter(k=>cols.has(k)),total=blank();
  for(const k of order){finish(cols.get(k));for(const [f] of LINES)total[f]+=cols.get(k)[f]}
  return {cols:order.map(k=>[k,cols.get(k)]),total,orders,missingCost:missing.size,stockValue,
    products:[...products.values()].filter(r=>r.qty||r.revenue||r.stock).map(r=>({...r,profit:r.revenue-r.cogs})).sort((a,b)=>b.profit-a.profit),
    expenses:[...expenses].sort((a,b)=>b[1]-a[1]),incomes:[...incomes].sort((a,b)=>b[1]-a[1])};
}

// Lưu chuyển tiền tệ (phương pháp trực tiếp, từ phiếu thu / chi mọi sổ) và chỉ số phải thu / phải trả.
// Tiền đầu / cuối kỳ lấy đúng như Sổ quỹ (cash-consolidated.js); chuyển quỹ nội bộ thu = chi nên không làm đổi tổng.
const FLOW=[['inCustomer','Thu tiền khách hàng',1],['inOther','Thu nhập khác',1],['outSupplier','Chi trả nhà cung cấp',-1],['outExpense','Chi phí khác',-1]];
export function cashFlow(spaces,from,to){
  const {groups}=consolidate(spaces,from,to),f={inCustomer:0,inOther:0,outSupplier:0,outExpense:0,transferIn:0,transferOut:0};
  for(const sp of spaces)for(const v of sp.data?.cashVouchers||[]){
    if(v.status==='cancelled'||v.date<from||v.date>to)continue;const a=num(v.amount);
    if(v.kind==='receipt')f[v.reason==='customer'?'inCustomer':v.reason==='transfer_in'?'transferIn':'inOther']+=a;
    else f[v.reason==='supplier'?'outSupplier':v.reason==='transfer_out'?'transferOut':'outExpense']+=a;
  }
  const sum=(xs,k)=>xs.reduce((n,g)=>n+g[k],0),cash=groups.filter(g=>g.type==='cash'),bank=groups.filter(g=>g.type==='bank');
  f.net=f.inCustomer+f.inOther-f.outSupplier-f.outExpense;
  f.opening=sum(groups,'opening');f.closing=sum(groups,'closing');f.other=f.closing-f.opening-f.net;
  f.openCash=sum(cash,'opening');f.closeCash=sum(cash,'closing');f.openBank=sum(bank,'opening');f.closeBank=sum(bank,'closing');
  const debt=consolidateDebt(spaces,from,to).rows,sup=supplierAllRows(spaces,from,to),tot=(xs,k)=>xs.reduce((n,r)=>n+num(r[k]),0);
  f.recOpen=tot(debt,'opening');f.recUp=tot(debt,'increase');f.recDown=tot(debt,'decrease');f.recClose=tot(debt,'closing');
  f.payOpen=tot(sup,'opening');f.payUp=tot(sup,'increase');f.payDown=tot(sup,'decrease');f.payClose=tot(sup,'closing');f.purchases=tot(sup,'purchases');
  f.days=Math.max(1,Math.round((Date.parse(to)-Date.parse(from))/864e5)+1);
  return f;
}
const CF_ROWS=[
  ['h','I. Lưu chuyển tiền từ hoạt động kinh doanh'],...FLOW.map(([k,t,sg])=>['v',(sg>0?'+ ':'− ')+t,k]),['s','Lưu chuyển tiền thuần trong kỳ','net'],
  ['h','II. Tiền và tương đương tiền'],['v','Tiền đầu kỳ','opening'],['v','  · Tiền mặt','openCash'],['v','  · Ngân hàng','openBank'],['v','Lưu chuyển thuần trong kỳ','net'],['v','Chênh lệch khác (phiếu không theo loại thu / chi)','other',1],['s','Tiền cuối kỳ','closing'],['v','  · Tiền mặt','closeCash'],['v','  · Ngân hàng','closeBank'],
  ['h','III. Phải thu khách hàng'],['v','Phải thu đầu kỳ','recOpen'],['v','+ Tăng (bán hàng, điều chỉnh tăng)','recUp'],['v','− Giảm (thu tiền, trả hàng, chiết khấu)','recDown'],['s','Phải thu cuối kỳ','recClose'],
  ['h','IV. Phải trả nhà cung cấp'],['v','Phải trả đầu kỳ','payOpen'],['v','+ Tăng (nhập mua hàng, điều chỉnh tăng)','payUp'],['v','− Giảm (trả tiền, chiết khấu, bù trừ)','payDown'],['s','Phải trả cuối kỳ','payClose'],
];
// Chỉ số dòng tiền (tính từ KQKD và lưu chuyển tiền của cùng kỳ).
const RATIOS=[
  ['Tỷ lệ thu tiền (thu khách / doanh thu thuần)',(f,p)=>p.total.net?f.inCustomer/p.total.net*100:null,'%'],
  ['Số ngày thu tiền bình quân (phải thu cuối kỳ / doanh thu thuần mỗi ngày)',(f,p)=>p.total.net>0?f.recClose/(p.total.net/f.days):null,' ngày'],
  ['Số ngày trả NCC bình quân (phải trả cuối kỳ / mua hàng mỗi ngày)',(f)=>f.purchases>0?f.payClose/(f.purchases/f.days):null,' ngày'],
  ['Dòng tiền thuần / lợi nhuận thuần',(f,p)=>p.total.profit?f.net/p.total.profit*100:null,'%'],
  ['Phải thu − phải trả cuối kỳ (vốn bị khách chiếm dụng ròng)',(f)=>f.recClose-f.payClose,' ₫'],
];

const ui={kind:'month',compare:false,arch:null,from:'',to:''};
export function accountingPage(){return '<section class="page acct-page"><div id="acct-root"><p class="muted">Đang tải số liệu các kho…</p></div></section>'}

export function bindAccounting(c){
  const root=document.querySelector('#acct-root');if(!root)return;
  const today=c.now();
  const entry=spacesFor('accounting',c);
  // Đang tải lại (đồng bộ, người khác lưu phiếu…): giữ nguyên bảng đang xem thay vì dòng "Đang tải" (trang ngắn lại làm nhảy lên đầu).
  const stale=()=>ui.html&&ui.key===ui.kind+'|'+ui.compare+'|'+ui.from+'|'+ui.to?(keepScroll(root,()=>{root.innerHTML=ui.html}),true):false;
  if(entry.error){root.innerHTML=`<p class="cloud-error">Không tải được số liệu các kho: ${esc(entry.error)}</p>`;return}
  if(!entry.spaces){if(!stale())root.innerHTML='<div class="report-loading"><span class="spinner"></span> Đang tải số liệu các kho…</div>';return}
  const all=liveSpaces(entry,c);
  // Kỳ chạm phần đã chốt sổ: đọc thêm chứng từ từ kho lưu trữ (một lần cho mỗi ngày bắt đầu).
  const source=from=>{
    if(!all.some(sp=>needsArchive(sp.data,from)))return {spaces:all};
    const refs=all.map(x=>x.data);let a=ui.arch;
    if(!(a&&a.from===from&&a.refs.length===refs.length&&a.refs.every((x,i)=>x===refs[i]))){
      const mine=a=ui.arch={from,refs,spaces:null,error:''};
      expandSpaces(all,from,c,()=>{}).then(s=>{mine.spaces=s;if(ui.arch===mine)draw()}).catch(e=>{mine.error=e?.message||String(e);if(ui.arch===mine)draw()});
    }
    return a.spaces?{spaces:a.spaces,note:'Kỳ này có phần đã chốt sổ: đã đọc thêm chứng từ từ kho lưu trữ.'}:a.error?{error:a.error}:{loading:true};
  };
  const draw=()=>{
    if(!ui.from){ui.from=today.slice(0,8)+'01';ui.to=today}
    const per=back=>ui.kind==='custom'?customPeriod(ui.from,ui.to,back):periodOf(ui.kind,today,back);
    const cur=per(0),prev=per(1),word=KINDS.find(k=>k[0]===ui.kind)[2];
    const src=source(ui.compare?prev.from:cur.from);
    const head=`<div class="page-head"><div><h1>Hạch toán kinh doanh</h1><p>Cộng mọi kho · ${__h(cur.label)}${ui.kind==="custom"?"":` (${dmy(cur.from)} – ${dmy(cur.to)})`}${ui.compare?` so với ${prev.label}`:''}</p></div><div class="page-actions"><button type="button" class="btn outline" data-acct-cost>Nhập giá vốn (Excel)</button><button type="button" class="btn outline" data-acct-excel ${src.spaces?'':'disabled'}>Xuất Excel</button></div></div>
      <div class="acct-bar"><div class="rp-quick">${KINDS.map(([k,t])=>`<button type="button" data-acct-kind="${k}" class="${ui.kind===k?'on':''}">${t}</button>`).join('')}</div>
      ${ui.kind==='custom'?`<span class="acct-range"><input type="date" data-acct-from value="${ui.from}" max="${today}"> – <input type="date" data-acct-to value="${ui.to}" max="${today}"></span>`:''}<label class="acct-compare"><input type="checkbox" data-acct-compare ${ui.compare?'checked':''}> So sánh với ${word} (${__h(prev.label)})</label></div>`;
    if(!src.spaces&&!src.error&&stale()){wire(ui.data);return}
    if(!src.spaces){root.innerHTML=head+(src.error?`<p class="cloud-error">Chưa đọc được kho lưu trữ (${esc(src.error)}). Kỳ này có phần đã chốt sổ nên chưa tính, để không thiếu chứng từ cũ.</p>`:'<div class="report-loading"><span class="spinner"></span> Đang đọc chứng từ đã chốt sổ…</div>');wire(null);return}
    const sp=src.spaces,r=profitAndLoss(sp,cur.from,cur.to),f=cashFlow(sp,cur.from,cur.to);
    const pr=ui.compare?profitAndLoss(sp,prev.from,prev.to):null,pf=ui.compare?cashFlow(sp,prev.from,prev.to):null;
    const pct=(a,b)=>b?(a/b*100).toFixed(1).replace('.',',')+'%':'—';
    const delta=(a,b)=>{const d=a-b;return `<td class="money">${d>0?'+':''}${fmt(d)}</td><td class="money">${b?((d/Math.abs(b))*100).toFixed(1).replace('.',',')+'%':'—'}</td>`};
    const card=(t,v,sub,pv)=>`<article><span>${t}</span><strong class="${v<0?'neg':''}">${fmt(v)} ₫</strong><small>${sub||''}${pv!==undefined?`${sub?' · ':''}${word}: ${fmt(pv)} ₫`:''}</small></article>`;
    const cmpHead=`<th class="money">${esc(prev.label)}</th><th class="money">${esc(cur.label)}</th><th class="money">Chênh lệch</th><th class="money">%</th>`;
    const kq=ui.compare
      ?`<thead><tr><th>Chỉ tiêu</th>${cmpHead}</tr></thead><tbody>${LINES.map(([k,t,lvl])=>`<tr class="${lvl?'acct-sum acct-l'+lvl:''}"><td>${sign(k,lvl)}${t}</td><td class="money">${fmt(pr.total[k])}</td><td class="money">${fmt(r.total[k])}</td>${delta(r.total[k],pr.total[k])}</tr>`).join('')}</tbody>`
      :`<thead><tr><th>Chỉ tiêu</th><th class="money">Tổng</th>${r.cols.map(([k])=>`<th class="money">${esc(colName(k))}</th>`).join('')}</tr></thead><tbody>${LINES.map(([k,t,lvl])=>`<tr class="${lvl?'acct-sum acct-l'+lvl:''}"><td>${sign(k,lvl)}${t}</td><td class="money">${fmt(r.total[k])}</td>${r.cols.map(([,v])=>`<td class="money">${fmt(v[k])}</td>`).join('')}</tr>`).join('')}</tbody>`;
    const cf=`<thead><tr><th>Chỉ tiêu</th>${ui.compare?cmpHead:`<th class="money">${esc(cur.label)}</th>`}</tr></thead><tbody>${CF_ROWS.filter(([t,,k,opt])=>!(opt&&!Math.round(f[k])&&!(pf&&Math.round(pf[k])))).map(([t,label,k])=>t==='h'?`<tr class="acct-head"><td colspan="${ui.compare?5:2}">${label}</td></tr>`:`<tr class="${t==='s'?'acct-sum':''}"><td>${esc(label)}</td>${ui.compare?`<td class="money">${fmt(pf[k])}</td><td class="money">${fmt(f[k])}</td>${delta(f[k],pf[k])}`:`<td class="money">${fmt(f[k])}</td>`}</tr>`).join('')}</tbody>`;
    const rv=(fn,ff,pp,u)=>{const v=fn(ff,pp);return v===null||!Number.isFinite(v)?'—':u===' ₫'?fmt(v)+u:(Math.round(v*10)/10).toString().replace('.',',')+u};
    const ratios=`<thead><tr><th>Chỉ số</th>${ui.compare?`<th class="money">${esc(prev.label)}</th>`:''}<th class="money">${esc(cur.label)}</th></tr></thead><tbody>${RATIOS.map(([t,fn,u])=>`<tr><td>${esc(t)}</td>${ui.compare?`<td class="money">${rv(fn,pf,pr,u)}</td>`:''}<td class="money"><b>${rv(fn,f,r,u)}</b></td></tr>`).join('')}</tbody>`;
    const html=head+`${src.note?`<p class="muted">${esc(src.note)}</p>`:''}
      <div class="overview-cards acct-cards">${card('Doanh thu thuần',r.total.net,fmt(r.orders)+' hoá đơn',pr?.total.net)}${card('Lợi nhuận thuần',r.total.profit,'Biên ròng '+pct(r.total.profit,r.total.net),pr?.total.profit)}${card('Dòng tiền thuần',f.net,'',pf?.net)}${card('Phải thu / phải trả cuối kỳ',f.recClose-f.payClose,`Thu ${fmt(f.recClose)} · Trả ${fmt(f.payClose)}`)}</div>
      ${r.missingCost?`<p class="acct-warn">${fmt(r.missingCost)} mã hàng có bán trong kỳ nhưng chưa có giá nhập nào: giá vốn của các mã này đang tính 0 (lợi nhuận bị cao hơn thực tế). Xem bảng theo mã hàng, cột Giá vốn = 0.</p>`:''}
      <h2 class="acct-h">Báo cáo kết quả kinh doanh</h2><div class="commerce-table acct-table"><table class="data-table">${kq}</table></div>
      <h2 class="acct-h">Báo cáo lưu chuyển tiền tệ</h2><div class="commerce-table acct-table"><table class="data-table">${cf}</table></div>
      <h2 class="acct-h">Chỉ số dòng tiền</h2><div class="commerce-table acct-table"><table class="data-table">${ratios}</table></div>
      <div class="acct-grid"><div><h2 class="acct-h">Chi phí theo loại · ${esc(cur.label)}</h2><div class="commerce-table"><table class="data-table"><thead><tr><th>Loại chi</th><th class="money">Số tiền</th><th class="money">Tỷ trọng</th></tr></thead><tbody>${r.expenses.map(([n,v])=>`<tr><td>${esc(n)}</td><td class="money">${fmt(v)}</td><td class="money">${pct(v,r.total.expense)}</td></tr>`).join('')||'<tr><td colspan="3">Không có phiếu chi hạch toán vào kết quả kinh doanh.</td></tr>'}</tbody></table></div></div>
      <div><h2 class="acct-h">Thu nhập khác · ${esc(cur.label)}</h2><div class="commerce-table"><table class="data-table"><thead><tr><th>Loại thu</th><th class="money">Số tiền</th></tr></thead><tbody>${r.incomes.map(([n,v])=>`<tr><td>${esc(n)}</td><td class="money">${fmt(v)}</td></tr>`).join('')||'<tr><td colspan="2">Không có.</td></tr>'}</tbody></table></div></div></div>
      <h2 class="acct-h">Lãi gộp và tồn kho theo mã hàng · ${esc(cur.label)} <small class="muted">· Giá trị hàng tồn cuối kỳ: <b>${fmt(r.stockValue)} ₫</b></small></h2>
      <div class="commerce-table acct-products"><table class="data-table" data-tt="acct-products"><thead><tr><th>Kho</th><th>Mã hàng</th><th>Tên hàng</th><th>ĐVT</th><th class="money">SL bán ròng</th><th class="money" data-sum="money">Doanh thu</th><th class="money" data-sum="money">Giá vốn</th><th class="money" data-sum="money">Lãi gộp</th><th class="money">Biên</th><th class="money">Tồn cuối kỳ</th><th class="money" data-sum="money">Giá trị tồn</th></tr></thead><tbody>${r.products.map(p=>`<tr><td>${esc(colName(p.kho))}</td><td><b>${esc(p.code)}</b></td><td>${esc(p.name)}</td><td>${esc(p.unit)}</td><td class="money">${fmt(p.qty)}</td><td class="money">${fmt(p.revenue)}</td><td class="money ${!p.cogs&&!p.service?'acct-zero':''}">${fmt(p.cogs)}</td><td class="money ${p.profit<0?'neg':''}">${fmt(p.profit)}</td><td class="money">${p.revenue?pct(p.profit,p.revenue):'—'}</td><td class="money">${p.service?'—':fmt(p.stock)}</td><td class="money">${p.service?'—':fmt(p.stockValue)}</td></tr>`).join('')||'<tr><td colspan="11">Không có bán hàng hay tồn kho trong kỳ.</td></tr>'}</tbody></table></div>
      <p class="muted acct-help">Giá vốn = SL bán × giá nhập bình quân của mã hàng (các phiếu nhập mua của kho đó đến hết kỳ); hàng trả lại trừ giá vốn theo cùng giá. Chi phí và thu nhập khác của KQKD chỉ lấy phiếu thu / chi có tích "Hạch toán vào kết quả hoạt động kinh doanh"; lưu chuyển tiền tệ lấy mọi phiếu thu / chi chưa huỷ (chuyển quỹ nội bộ không tính). Phải thu / phải trả cộng mọi kho, như trang Công nợ.</p>`;
    ui.html=html;ui.key=ui.kind+'|'+ui.compare+'|'+ui.from+'|'+ui.to;ui.data={r,f,pr,pf,cur,prev};
    keepScroll(root,()=>{root.innerHTML=html});
    wire(ui.data);
  };
  const wire=d=>{
    root.querySelectorAll('[data-acct-kind]').forEach(b=>b.onclick=()=>{ui.kind=b.dataset.acctKind;draw()});
    const fi=root.querySelector('[data-acct-from]'),ti=root.querySelector('[data-acct-to]');
    if(fi&&ti){const go=()=>{if(!fi.value||!ti.value)return;let a=fi.value,b=ti.value;if(a>b)[a,b]=[b,a];ui.from=a;ui.to=b;draw()};fi.onchange=go;ti.onchange=go}
    const cmp=root.querySelector('[data-acct-compare]');if(cmp)cmp.onchange=()=>{ui.compare=cmp.checked;draw()};
    const x=root.querySelector('[data-acct-excel]');if(x&&d)x.onclick=()=>exportExcel(d,c);
    // Giá vốn nhập tay: file mẫu điền sẵn giá đang dùng (nhập tay đang hiệu lực, nếu không thì bình quân đến hôm nay).
    const cost=root.querySelector('[data-acct-cost]');if(cost)cost.onclick=()=>{const look=manualCostLookup(all),avg=new Map();
      openCostImport({...c,currentCost:(kho,pid)=>{const v=look(kho,pid,Date.now());if(v!==undefined)return v;if(!avg.has(kho))avg.set(kho,averageCosts(all.find(s=>s.id===kho)?.data||{},today));return avg.get(kho).get(pid)}},all,()=>{ui.arch=null;draw()})};
  };
  draw();
}
// Giữ vị trí cuộn của trang (và các khung cuộn chứa bảng) khi thay nội dung.
function keepScroll(root,fn){
  const els=[];for(let e=root.parentElement;e;e=e.parentElement)if(e.scrollTop)els.push([e,e.scrollTop]);
  const se=document.scrollingElement,y=window.scrollY;fn();
  els.forEach(([e,t])=>{if(e.scrollTop!==t)e.scrollTop=t});if(y&&window.scrollY!==y)window.scrollTo(window.scrollX,y);else if(se&&y&&se.scrollTop!==y)se.scrollTop=y;
}
const sign=(k,lvl)=>lvl?'':'<span class="acct-sign">'+(['gross','otherIncome'].includes(k)?'+':'−')+'</span>';

function exportExcel({r,f,pr,pf,cur,prev},c){
  if(!window.XLSX)return c.toast?.('Chưa tải được bộ xuất Excel. Kiểm tra mạng rồi thử lại.');
  const X=window.XLSX,book=X.utils.book_new(),R=v=>Math.round(Number(v||0)),cmp=!!pr;
  const kq=[[`KẾT QUẢ KINH DOANH ${cur.label}${cmp?' so với '+prev.label:''}`],[],cmp?['Chỉ tiêu',prev.label,cur.label,'Chênh lệch']:['Chỉ tiêu','Tổng',...r.cols.map(([k])=>colName(k))],
    ...LINES.map(([k,t])=>cmp?[t,R(pr.total[k]),R(r.total[k]),R(r.total[k]-pr.total[k])]:[t,R(r.total[k]),...r.cols.map(([,v])=>R(v[k]))])];
  const ws1=X.utils.aoa_to_sheet(kq);ws1['!cols']=[{wch:36},...Array(6).fill({wch:18})];X.utils.book_append_sheet(book,ws1,'Ket qua KD');
  const lc=[[`LƯU CHUYỂN TIỀN TỆ ${cur.label}${cmp?' so với '+prev.label:''}`],[],cmp?['Chỉ tiêu',prev.label,cur.label,'Chênh lệch']:['Chỉ tiêu',cur.label],
    ...CF_ROWS.map(([t,label,k])=>t==='h'?[label]:cmp?[label.trim(),R(pf[k]),R(f[k]),R(f[k]-pf[k])]:[label.trim(),R(f[k])])];
  const ws4=X.utils.aoa_to_sheet(lc);ws4['!cols']=[{wch:46},{wch:18},{wch:18},{wch:18}];X.utils.book_append_sheet(book,ws4,'Luu chuyen tien');
  const ws2=X.utils.aoa_to_sheet([['Kho','Mã hàng','Tên hàng','ĐVT','SL bán ròng','Doanh thu','Giá vốn','Lãi gộp','Tồn cuối kỳ','Giá trị tồn'],...r.products.map(p=>[colName(p.kho),p.code,p.name,p.unit,p.qty,R(p.revenue),R(p.cogs),R(p.profit),p.service?'':p.stock,p.service?'':R(p.stockValue)])]);
  ws2['!cols']=[12,14,30,8,12,16,16,16,12,16].map(wch=>({wch}));X.utils.book_append_sheet(book,ws2,'Theo ma hang');
  const ws3=X.utils.aoa_to_sheet([['Loại chi','Số tiền'],...r.expenses.map(([n,v])=>[n,R(v)]),[],['Loại thu khác','Số tiền'],...r.incomes.map(([n,v])=>[n,R(v)])]);
  ws3['!cols']=[{wch:30},{wch:16}];X.utils.book_append_sheet(book,ws3,'Chi phi - Thu khac');
  X.writeFile(book,`HachToanKinhDoanh_${cur.from}_${cur.to}.xlsx`);
}
