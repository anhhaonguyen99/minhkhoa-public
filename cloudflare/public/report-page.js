// Trang "Tổng quan" (trước là "Báo cáo"; chỉ admin, chỉ xem), thiết kế cho điện thoại.
// Đầu trang trả lời ngay: trong kỳ (tháng / quý / năm) và kho đã chọn — bán bao nhiêu (số lượng,
// tiền), thu được bao nhiêu, tổng phải thu / phải trả, khách mới, khách dừng mua > 15 ngày,
// mã hàng mới, mã dừng bán > 30 ngày. Dưới là báo cáo khách hàng (đầu kỳ, phát sinh, cuối kỳ)
// và báo cáo tồn kho (đầu kỳ, nhập, xuất, cuối kỳ).
// Số liệu công nợ dùng chung hàm với trang Khách hàng / Nhà cung cấp nên luôn khớp nhau.
// Kỳ xem chạm vào thời gian đã chốt sổ: đọc thêm kho lưu trữ và dựng lại kho "như chưa chốt" trong bộ nhớ
// (report-archive.js) rồi tính bằng đúng các hàm bên dưới. Khách / mã "mới", "dừng" dùng periodClose.seen
// (ngày mua / bán đầu và cuối của các kỳ đã chốt) nên không phải đọc kho lưu trữ để biết.
import {consolidateDebt} from './debt-consolidated.js';
import {supplierAllRows} from './supplier-debt.js';
import {palletLedger} from './warehouse.js';
import {gidOf} from './customer-sync.js';
import {spacesFor,liveSpaces} from './all-spaces.js';
import {modal} from './compact-ui.js';
import {openConsolidatedDebt} from './debt-consolidated.js';
import {needsArchive,expandSpaces} from './report-archive.js';

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const NF_VN=new Intl.NumberFormat('vi-VN'),fmt=n=>NF_VN.format(Math.round(Number(n||0)));
const short=n=>{const a=Math.abs(n),s=n<0?'−':'';return a>=1e9?s+(a/1e9).toLocaleString('vi-VN',{maximumFractionDigits:2})+' tỷ':a>=1e6?s+(a/1e6).toLocaleString('vi-VN',{maximumFractionDigits:1})+' tr':s+fmt(a)};
const dmy=d=>d?d.slice(8,10)+'/'+d.slice(5,7)+'/'+d.slice(0,4):'';
const fold=v=>String(v??'').normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/gi,'d').toLowerCase();
const addDays=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*864e5).toISOString().slice(0,10);
const lastDay=(y,m)=>new Date(Date.UTC(y,m,0)).getUTCDate();
export const STOP_CUSTOMER=15,STOP_PRODUCT=30,LOOKBACK_CUSTOMER=90,LOOKBACK_PRODUCT=120;

// ---- kỳ báo cáo --------------------------------------------------------------------------
export function periodRange(kind,value){
  if(kind==='range'){const [from,to]=String(value).split('|');return {from,to,label:from===to?`Ngày ${dmy(from)}`:`${dmy(from)} – ${dmy(to)}`}}
  if(kind==='year'){const y=Number(value);return {from:`${y}-01-01`,to:`${y}-12-31`,label:`Năm ${y}`}}
  if(kind==='quarter'){const [y,q]=value.split('-Q').map(Number),m1=(q-1)*3+1,m3=m1+2;return {from:`${y}-${String(m1).padStart(2,'0')}-01`,to:`${y}-${String(m3).padStart(2,'0')}-${lastDay(y,m3)}`,label:`Quý ${q}/${y}`}}
  const [y,m]=value.split('-').map(Number);return {from:`${value}-01`,to:`${value}-${lastDay(y,m)}`,label:`Tháng ${m}/${y}`};
}
export function previousValue(kind,value){
  if(kind==='range'){const [from,to]=String(value).split('|'),n=Math.round((Date.parse(to)-Date.parse(from))/864e5)+1;return `${addDays(from,-n)}|${addDays(from,-1)}`}
  if(kind==='year')return String(Number(value)-1);
  if(kind==='quarter'){let [y,q]=value.split('-Q').map(Number);q--;if(!q){q=4;y--}return `${y}-Q${q}`}
  let [y,m]=value.split('-').map(Number);m--;if(!m){m=12;y--}return `${y}-${String(m).padStart(2,'0')}`;
}
// Lọc nhanh: Hôm nay, Hôm qua, 7 ngày qua, Tháng này, Tháng trước, Tùy chỉnh (từ ngày – đến ngày).
export const QUICK=[['today','Hôm nay'],['yesterday','Hôm qua'],['7d','7 ngày qua'],['month','Tháng này'],['lastmonth','Tháng trước'],['custom','Tùy chỉnh']];
export function quickRange(key,today,cur){
  if(key==='today')return {kind:'range',value:`${today}|${today}`};
  if(key==='yesterday'){const y=addDays(today,-1);return {kind:'range',value:`${y}|${y}`}}
  if(key==='7d')return {kind:'range',value:`${addDays(today,-6)}|${today}`};
  if(key==='month')return {kind:'month',value:today.slice(0,7)};
  if(key==='lastmonth')return {kind:'month',value:previousValue('month',today.slice(0,7))};
  const r=cur||{from:today.slice(0,8)+'01',to:today};return {kind:'range',value:`${r.from}|${r.to}`};
}
function quickOn(today){
  if(ui.preset==='custom'&&ui.kind==='range')return 'custom';
  for(const [k] of QUICK.slice(0,5)){const r=quickRange(k,today);if(r.kind===ui.kind&&r.value===ui.value)return k}
  return ui.kind==='range'?'custom':'';
}
function periodOptions(kind,today){
  const y=Number(today.slice(0,4)),m=Number(today.slice(5,7)),out=[];
  if(kind==='year'){for(let i=0;i<5;i++)out.push([String(y-i),`Năm ${y-i}`]);return out}
  if(kind==='quarter'){let yy=y,q=Math.ceil(m/3);for(let i=0;i<8;i++){out.push([`${yy}-Q${q}`,`Quý ${q}/${yy}`]);q--;if(!q){q=4;yy--}}return out}
  let yy=y,mm=m;for(let i=0;i<24;i++){out.push([`${yy}-${String(mm).padStart(2,'0')}`,`Tháng ${mm}/${yy}`]);mm--;if(!mm){mm=12;yy--}}return out;
}
const currentValue=(kind,today)=>kind==='year'?today.slice(0,4):kind==='quarter'?`${today.slice(0,4)}-Q${Math.ceil(Number(today.slice(5,7))/3)}`:today.slice(0,7);

// ---- số liệu -------------------------------------------------------------------------------
const isWalkIn=c=>/^khach ?le$/.test(fold(c?.name).trim());
const isReturn=d=>!!(d.returnOrderId||d.returnSource);
// Bán hàng trong kỳ: số lượng theo đơn vị tính (không tính dòng phí như PALLET), tiền, thu tiền khách.
export function salesStats(spaces,from,to){
  const units=new Map();let money=0,orders=0,returns=0,received=0,otherIncome=0,expense=0;
  for(const sp of spaces){
    const s=sp.data||{},products=new Map((s.products||[]).map(p=>[p.id,p]));
    for(const o of s.orders||[]){
      if(o.status==='cancelled'||!(o.date>=from&&o.date<=to))continue;orders++;money+=Number(o.total||0);
      for(const l of o.lines||[]){const p=products.get(l.productId);if(p?.trackStock===false)continue;const u=String(p?.unit||'').trim().toLowerCase()||'đv';units.set(u,(units.get(u)||0)+Number(l.qty||0))}
    }
    for(const d of s.inventoryDocs||[])if(isReturn(d)&&d.status!=='cancelled'&&d.date>=from&&d.date<=to)returns+=Number(d.creditAmount||0);
    for(const v of s.cashVouchers||[])if(v.kind==='receipt'&&v.reason==='customer'&&v.status!=='cancelled'&&v.date>=from&&v.date<=to)received+=Number(v.amount||0);
    // Phiếu thu / chi có tích "Hạch toán vào kết quả hoạt động kinh doanh" (cash-voucher-form.js).
    for(const v of s.cashVouchers||[])if(v.inResult===true&&v.status!=='cancelled'&&v.date>=from&&v.date<=to){if(v.reason==='other_income')otherIncome+=Number(v.amount||0);else if(v.reason==='other_expense')expense+=Number(v.amount||0)}
  }
  const qty=[...units].sort((a,b)=>b[1]-a[1]);
  return {money,orders,returns,net:money-returns,received,otherIncome,expense,qty,mainQty:qty[0]?.[1]||0,mainUnit:qty[0]?.[0]||''};
}
// Khách mới (mua lần đầu trong kỳ, không có lịch sử KiotViet) và khách dừng mua
// (có mua trong 90 ngày trước ngày xét nhưng không mua 15 ngày gần nhất).
export function customerActivity(spaces,from,to,ref){
  const info=new Map();
  for(const sp of spaces){
    const s=sp.data||{},byId=new Map();
    for(const c of s.customers||[]){
      if(isWalkIn(c))continue;byId.set(c.id,c);const k=gidOf(c);let r=info.get(k);
      if(!r){r={key:k,code:c.code||'',name:c.name||'',phone:c.phone||'',first:'',last:'',hist:false,histLast:''};info.set(k,r)}
      if(Number(c.historicalSales||0)>0)r.hist=true;if((c.lastTransactionDate||'')>r.histLast)r.histLast=c.lastTransactionDate;
    }
    for(const o of s.orders||[]){const c=o.status==='cancelled'?null:byId.get(o.customerId);if(!c)continue;const r=info.get(gidOf(c));if(!r.first||o.date<r.first)r.first=o.date;if(o.date>r.last)r.last=o.date}
    // Hoá đơn của kỳ đã chốt không còn trong dữ liệu: lấy ngày mua đầu / cuối đã lưu lúc chốt (periodClose.seen).
    const seenC=s.periodClose?.seen?.customers||{};
    for(const [id,c] of byId){const v=seenC[id];if(!v)continue;const r=info.get(gidOf(c));if(!r.first||v[0]<r.first)r.first=v[0];if(v[1]>r.last)r.last=v[1]}
  }
  const stopFrom=addDays(ref,-LOOKBACK_CUSTOMER),stopTo=addDays(ref,-STOP_CUSTOMER-1),all=[...info.values()];
  const fresh=all.filter(r=>r.first&&r.first>=from&&r.first<=to&&!r.hist).sort((a,b)=>b.first.localeCompare(a.first));
  const stopped=all.map(r=>({...r,lastAny:[r.last,r.histLast].sort().at(-1)||''})).filter(r=>r.lastAny&&r.lastAny>=stopFrom&&r.lastAny<=stopTo).sort((a,b)=>b.lastAny.localeCompare(a.lastAny));
  return {fresh,stopped};
}
// Mã hàng mới (lần đầu nhập hoặc bán trong kỳ) và mã dừng bán (bán trong 120 ngày trước nhưng
// không bán 30 ngày gần nhất). Một mã ở nhiều kho được gộp theo mã.
export function productActivity(spaces,from,to,ref){
  const info=new Map(),key=p=>String(p.code||'').replace(/\s+/g,'').toUpperCase();
  for(const sp of spaces){
    const s=sp.data||{},byId=new Map();
    for(const p of s.products||[]){if(p.trackStock===false)continue;byId.set(p.id,p);const k=key(p);let r=info.get(k);if(!r){r={key:k,code:p.code,name:p.name,first:'',lastSale:'',opening:0,spaces:new Set()};info.set(k,r)}r.opening+=Number(p.openingStock||0);r.spaces.add(sp.name)}
    // Mã đã có giá bán từ KiotViet (trước khi dùng app) không tính là mã mới.
    for(const x of s.lastPrices||[]){const p=byId.get(x.productId);if(p)info.get(key(p)).opening+=1}
    // Mã đã nhập / bán trong kỳ đã chốt, hoặc có tồn đầu kỳ được gộp vào phiếu số dư chuyển kỳ (periodClose.seen).
    const seenP=s.periodClose?.seen?.products||{};
    for(const [id,p] of byId){const v=seenP[id];if(!v)continue;const r=info.get(key(p));if(v[0]&&(!r.first||v[0]<r.first))r.first=v[0];if(v[1]&&v[1]>r.lastSale)r.lastSale=v[1];if(v[2])r.opening+=1}
    const touch=(pid,date,sale)=>{const p=byId.get(pid);if(!p)return;const r=info.get(key(p));if(!r.first||date<r.first)r.first=date;if(sale&&date>r.lastSale)r.lastSale=date};
    for(const o of s.orders||[])if(o.status!=='cancelled')for(const l of o.lines||[])touch(l.productId,o.date,true);
    for(const d of s.inventoryDocs||[])if(d.type==='receipt'&&!isReturn(d)&&!d.periodCarry&&d.status!=='cancelled')for(const l of d.lines||[])touch(l.productId,d.date,false);
  }
  const stopFrom=addDays(ref,-LOOKBACK_PRODUCT),stopTo=addDays(ref,-STOP_PRODUCT-1),all=[...info.values()];
  const fresh=all.filter(r=>r.first&&r.first>=from&&r.first<=to&&!r.opening).sort((a,b)=>b.first.localeCompare(a.first));
  const stopped=all.filter(r=>r.lastSale&&r.lastSale>=stopFrom&&r.lastSale<=stopTo).sort((a,b)=>b.lastSale.localeCompare(a.lastSale));
  return {fresh,stopped};
}
// Tồn kho theo mã: đầu kỳ, nhập, xuất (bán + xuất khác), cuối kỳ.
export function stockReport(spaces,from,to){
  const rows=[];
  for(const sp of spaces){
    const s=sp.data||{};
    for(const p of s.products||[]){
      if(p.trackStock===false)continue;
      const {moves}=palletLedger(s,p,to);let opening=0,input=0,sold=0,other=0;
      for(const m of moves){const q=Number(m.qty||0),inn=m.type==='receipt';if(m.date<from)opening+=inn?q:-q;else if(inn)input+=q;else if(m.type==='sale')sold+=q;else other+=q}
      const closing=opening+input-sold-other;
      if(!opening&&!input&&!sold&&!other&&!closing)continue;
      rows.push({space:sp.id,spaceName:sp.name,code:p.code,name:p.name,unit:p.unit||'',opening,input,sold,other,closing});
    }
  }
  return rows.sort((a,b)=>String(a.code).localeCompare(String(b.code),'vi',{numeric:true}));
}

// ---- popup một mã hàng: tồn từng kho, pallet, khách mua, phát sinh trong kỳ (chỉ xem) ----------
const codeKey=v=>String(v??'').replace(/\s+/g,'').toUpperCase();
const MOVE={receipt:'Nhập',sale:'Bán',issue:'Xuất'};
export function openProductPopup(spaces,code,from,to,label){
  const key=codeKey(code),parts=[],moves=[],buyers=new Map();let name='',unit='';
  for(const sp of spaces){
    const s=sp.data||{},p=(s.products||[]).find(x=>codeKey(x.code)===key);if(!p)continue;name||=p.name;unit||=p.unit||'';
    const orders=new Map((s.orders||[]).map(o=>[o.id,o])),customers=new Map((s.customers||[]).map(c=>[c.id,c]));
    const led=p.trackStock===false?{moves:[],balances:new Map()}:palletLedger(s,p,to);let opening=0,input=0,sold=0,other=0,money=0;
    for(const m of led.moves){const q=Number(m.qty||0),inn=m.type==='receipt';if(m.date<from){opening+=inn?q:-q;continue}
      if(inn)input+=q;else if(m.type==='sale')sold+=q;else other+=q;
      const o=m.type==='sale'?orders.get(m.id):null,cu=o?customers.get(o.customerId):null;
      moves.push({date:m.date,no:m.docNo||'',kind:MOVE[m.type]||m.reason||'',reason:m.reason||'',qty:inn?q:-q,pallet:m.palletCode||'',who:cu?.name||'',space:sp.name})}
    for(const o of s.orders||[]){if(o.status==='cancelled'||!(o.date>=from&&o.date<=to))continue;for(const l of o.lines||[]){if(l.productId!==p.id)continue;const cu=customers.get(o.customerId),k=cu?.name||'—';const b=buyers.get(k)||{name:k,qty:0,money:0,n:0};b.qty+=Number(l.qty||0);b.money+=Number(l.qty||0)*Number(l.unitPrice||0);b.n++;buyers.set(k,b);money+=Number(l.qty||0)*Number(l.unitPrice||0)}}
    const lots=[...led.balances].filter(([,q])=>Math.abs(q)>1e-9).map(([c,q])=>({code:c,qty:q}));
    parts.push({space:sp.name,opening,input,sold,other,closing:opening+input-sold-other,money,lots});
  }
  const sum=k=>parts.reduce((n,x)=>n+x[k],0),top=[...buyers.values()].sort((a,b)=>b.qty-a.qty);
  const m=modal(`${code} · ${name}`);m.root.querySelector('.commerce-dialog').classList.add('rp-pop');
  m.body.innerHTML=`<p class="rp-pop-sub">${esc(label)} · ${esc(unit)}${parts.length>1?' · '+parts.length+' kho':''}</p>
  <div class="rp-sum"><div><span>Đầu kỳ</span><b>${fmt(sum('opening'))}</b></div><div><span>Nhập</span><b>${fmt(sum('input'))}</b></div><div><span>Xuất</span><b>${fmt(sum('sold')+sum('other'))}</b></div><div><span>Cuối kỳ</span><b>${fmt(sum('closing'))}</b></div></div>
  <div class="rp-pop-cards"><div><span>Bán trong kỳ</span><b>${fmt(sum('sold'))} ${esc(unit)}</b></div><div><span>Tiền bán</span><b>${fmt(sum('money'))} ₫</b></div><div><span>Khách mua</span><b>${fmt(top.length)}</b></div></div>
  ${parts.length>1?`<h3>Theo kho</h3>${parts.map(x=>`<div class="rp-li"><span><b>${esc(x.space)}</b><small>đầu ${fmt(x.opening)} · nhập ${fmt(x.input)} · xuất ${fmt(x.sold+x.other)}</small></span><em>cuối ${fmt(x.closing)}</em></div>`).join('')}`:''}
  <h3>Tồn từng pallet (cuối kỳ)</h3>${parts.flatMap(x=>x.lots.map(l=>`<div class="rp-li"><span><b>${esc(l.code)}</b>${parts.length>1?`<small>${esc(x.space)}</small>`:''}</span><em class="${l.qty<0?'neg':''}">${fmt(l.qty)}</em></div>`)).join('')||'<p class="muted">Không còn tồn.</p>'}
  <h3>Khách mua trong kỳ</h3>${top.slice(0,30).map(b=>`<div class="rp-li"><span><b>${esc(b.name)}</b><small>${fmt(b.n)} lần · ${fmt(b.money)} ₫</small></span><em>${fmt(b.qty)} ${esc(unit)}</em></div>`).join('')||'<p class="muted">Chưa bán trong kỳ.</p>'}${top.length>30?`<p class="muted">… và ${fmt(top.length-30)} khách khác</p>`:''}
  <h3>Phát sinh trong kỳ (${fmt(moves.length)})</h3>${moves.sort((a,b)=>b.date.localeCompare(a.date)||String(b.no).localeCompare(String(a.no))).slice(0,150).map(x=>`<div class="rp-li"><span><b>${esc(x.no)}</b> <small class="rp-kind">${esc(x.kind)}</small><small>${dmy(x.date)}${x.who?' · '+esc(x.who):x.reason&&x.kind!==x.reason?' · '+esc(x.reason):''}${x.pallet?' · '+esc(x.pallet):''}</small></span><em class="${x.qty<0?'out':'in'}">${x.qty>0?'+':''}${fmt(x.qty)}</em></div>`).join('')||'<p class="muted">Không có phát sinh.</p>'}${moves.length>150?'<p class="muted">Hiển thị 150 phát sinh mới nhất.</p>':''}`;
}

// ---- giao diện -----------------------------------------------------------------------------
// Mở sẵn một lựa chọn lọc nhanh (admin đăng nhập: "Hôm nay").
export function presetReport(key,today){const r=quickRange(key,today);Object.assign(ui,{preset:key,kind:r.kind,value:r.value})}
const ui={preset:'',kind:'month',value:'',space:'*',tab:'',search:'',sort:'closing',limit:40,open:'',active:true,cacheKey:'',data:null};
const SALES_SPACES=['giay','nep','khac'];

export function reportsPage(){return `<section class="page report-page"><div id="report-root"><p class="muted">Đang tải số liệu các kho…</p></div></section>`}

export function bindReports(c){
  const root=document.querySelector('#report-root');if(!root)return;
  const today=c.now();if(!ui.value)ui.value=currentValue(ui.kind,today);
  const entry=spacesFor('reports',c);
  if(entry.error){root.innerHTML=`<p class="cloud-error">Không tải được số liệu các kho: ${esc(entry.error)}</p>`;return}
  if(!entry.spaces){root.innerHTML='<div class="report-loading"><span class="spinner"></span> Đang tải số liệu các kho…</div>';return}
  const all=liveSpaces(entry,c),warehouses=all.filter(s=>SALES_SPACES.includes(s.id)).sort((a,b)=>SALES_SPACES.indexOf(a.id)-SALES_SPACES.indexOf(b.id));
  if(ui.space!=='*'&&!warehouses.some(s=>s.id===ui.space))ui.space='*';
  // Đọc kho lưu trữ khi kỳ xem (hoặc kỳ liền trước dùng để so sánh) chạm vào thời gian đã chốt sổ.
  const showProgress=()=>{const el=root.querySelector('[data-rp-arch]');if(el&&ui.arch)el.textContent=[...ui.arch.prog.values()].map(([name,n,t])=>`${name} ${fmt(n)}/${fmt(t)}`).join(' · ')};
  const sourceFor=need=>{
    const refs=all.map(x=>x.data);
    if(!all.some(sp=>needsArchive(sp.data,need)))return {spaces:all,note:''};
    let a=ui.arch;
    if(!(a&&a.need===need&&a.refs.length===refs.length&&a.refs.every((x,i)=>x===refs[i]))){
      const mine=a=ui.arch={need,refs,spaces:null,error:'',prog:new Map(),note:''};
      expandSpaces(all,need,c,(sp,n,t)=>{mine.prog.set(sp.id,[sp.name,n,t]);if(ui.arch===mine)showProgress()}).then(spaces=>{
        const docs=spaces.reduce((n,x)=>n+(x.archive?.docs||0),0),through=spaces.map(x=>x.archive?.through||'').sort().at(-1);
        mine.spaces=spaces;mine.note=`Kỳ này có số liệu đã chốt sổ (đến ${dmy(through)}): đã đọc thêm ${fmt(docs)} chứng từ từ kho lưu trữ.`;if(ui.arch===mine)draw();
      }).catch(e=>{mine.error=e?.message||String(e);if(ui.arch===mine)draw()});
    }
    if(a.spaces)return {spaces:a.spaces,note:a.note};
    if(a.error)return {failed:true,note:`Chưa đọc được kho lưu trữ (${a.error}). Kỳ này có phần đã chốt sổ nên chưa hiện số liệu, để không bị thiếu hoá đơn cũ.`};
    return {loading:true};
  };
  const draw=()=>{
    const {from,to,label}=periodRange(ui.kind,ui.value),prev=periodRange(ui.kind,previousValue(ui.kind,ui.value));
    const ref=to<today?to:today;
    const spaceName=ui.space==='*'?'Tất cả kho':warehouses.find(w=>w.id===ui.space)?.name||'';
    const headHtml=`<div class="rp-head">
      <div class="rp-title"><h1>Tổng quan</h1><span>${esc(label)} · ${esc(spaceName)}</span></div>
      <div class="rp-quick">${QUICK.map(([k,t])=>`<button type="button" data-rp-quick="${k}" class="${quickOn(today)===k?'on':''}">${t}</button>`).join('')}</div>
      <div class="rp-pickers">${ui.kind==='range'?`<div class="rp-range"><label>Từ<input type="date" data-rp-from value="${from}" max="${to}"></label><label>Đến<input type="date" data-rp-to value="${to}" min="${from}"></label></div>`:`<select data-rp-value>${periodOptions(ui.kind,today).map(([v,t])=>`<option value="${v}" ${v===ui.value?'selected':''}>${t}</option>`).join('')}</select>`}</div>
      <div class="rp-chips">${[['*','Tất cả'],...warehouses.map(w=>[w.id,w.name.replace(/^Kho\s+/i,'').replace(/^./,ch=>ch.toUpperCase())])].map(([id,t])=>`<button type="button" data-rp-space="${id}" class="${ui.space===id?'on':''}">${esc(t)}</button>`).join('')}</div>
    </div>`;
    const src=sourceFor(from<prev.from?from:prev.from);
    if(src.loading){root.innerHTML=`${headHtml}<div class="report-loading"><span class="spinner"></span> Đang đọc kho lưu trữ (kỳ đã chốt sổ)… <span data-rp-arch></span></div>`;bind();showProgress();return}
    if(src.failed){root.innerHTML=`${headHtml}<p class="rp-note rp-arch warn">${esc(src.note)}</p><button type="button" class="btn outline" data-rp-retry>Thử lại</button>`;bind();return}
    const all2=src.spaces,wh2=all2.filter(x=>SALES_SPACES.includes(x.id)).sort((x,y)=>SALES_SPACES.indexOf(x.id)-SALES_SPACES.indexOf(y.id));
    const key=[ui.kind,ui.value,ui.space,today].join('|'),refs=all2.map(x=>x.data);
    // Số liệu tính lại khi đổi kỳ / kho (hoặc dữ liệu thay đổi); gõ tìm, đổi tab thì dùng lại.
    if(ui.cacheKey!==key||!ui.refs||ui.refs.length!==refs.length||ui.refs.some((x,i)=>x!==refs[i])){
      const sel=ui.space==='*'?wh2:wh2.filter(s=>s.id===ui.space);
      const money=ui.space==='*'?all2:sel; // sổ chung (Sổ quỹ) tính vào "Tất cả kho"
      // Công nợ theo kho: phiếu ở sổ chung tính vào kho ghi trên phiếu (kho-tag.js).
      const only=ui.space==='*'?'':ui.space,zero={opening:0,increase:0,decrease:0,closing:0};
      const debt=consolidateDebt(all2,from,to,only),supAll=supplierAllRows(all2,from,to),sup=only?supAll.map(r=>({...r,...(r.per[only]||zero)})):supAll;
      ui.data={sales:salesStats(money,from,to),prev:salesStats(money,prev.from,prev.to),debt,
        receivable:debt.rows.reduce((n,r)=>n+r.closing,0),payable:sup.reduce((n,r)=>n+r.closing,0),suppliers:sup,
        customers:customerActivity(sel,from,to,ref),products:productActivity(sel,from,to,ref),stock:null,sel};
      ui.cacheKey=key;ui.refs=refs;ui.limit=40;
    }
    const d=ui.data,s=d.sales;
    ui.srcSpaces=all2;
    const delta=(now,before)=>{if(!before)return '';const p=(now-before)/Math.abs(before)*100;return `<span class="rp-delta ${p>=0?'up':'down'}">${p>=0?'▲':'▼'} ${Math.abs(p).toLocaleString('vi-VN',{maximumFractionDigits:1})}%</span>`};
    const prevMain=d.prev.qty.find(([u])=>u===s.mainUnit)?.[1]||0;
    const kpi=(id,title,value,sub='',tone='')=>id?`<button type="button" class="rp-kpi ${tone} ${ui.open===id?'open':''}" data-rp-open="${id}"><span>${title}</span><strong>${value}</strong>${sub?`<small>${sub}</small>`:''}</button>`:`<div class="rp-kpi ${tone}"><span>${title}</span><strong>${value}</strong>${sub?`<small>${sub}</small>`:''}</div>`;
    const list=(id,rows,line)=>ui.open===id?`<div class="rp-list"><div class="rp-list-head"><b>${esc({cnew:'Khách mới',cstop:`Khách dừng mua > ${STOP_CUSTOMER} ngày`,pnew:'Mã hàng mới',pstop:`Mã dừng bán > ${STOP_PRODUCT} ngày`}[id])}</b><button type="button" class="link-btn" data-rp-open="">Đóng</button></div>${rows.length?rows.slice(0,200).map(line).join(''):'<p class="muted">Không có.</p>'}${rows.length>200?`<p class="muted">… và ${fmt(rows.length-200)} dòng nữa</p>`:''}</div>`:'';
    root.innerHTML=`
    ${headHtml}
    ${src.note?`<p class="rp-note rp-arch ${src.failed?'warn':''}">${esc(src.note)}</p>`:''}
    <div class="rp-hero">
      <div class="rp-big"><span>Tiền bán</span><strong>${fmt(s.money)} ₫</strong><small>${fmt(s.orders)} hoá đơn ${delta(s.money,d.prev.money)}${s.returns?` · trả hàng ${short(s.returns)}`:''}</small></div>
      <div class="rp-big"><span>Số lượng bán</span><strong>${fmt(s.mainQty)} <em>${esc(s.mainUnit)}</em></strong><small>${s.qty.slice(1).map(([u,q])=>`${fmt(q)} ${esc(u)}`).join(' · ')}${s.qty.length>1?' ':''}${delta(s.mainQty,prevMain)}</small></div>
    </div>
    <div class="rp-kpis">
      ${kpi('','Thu được',short(s.received)+' ₫','tiền khách trả trong kỳ','good')}
      ${kpi('','Thu nhập khác',short(s.otherIncome)+' ₫','phiếu thu có hạch toán KQKD','good')}
      ${kpi('','Chi phí',short(s.expense)+' ₫','phiếu chi có hạch toán KQKD','bad')}
      ${kpi('','Tổng phải thu',short(d.receivable)+' ₫','khách nợ đến '+dmy(to),'warn')}
      ${kpi('','Tổng phải trả',short(d.payable)+' ₫','nợ NCC đến '+dmy(to),'bad')}
      ${kpi('cnew','Khách mới',fmt(d.customers.fresh.length),'mua lần đầu trong kỳ')}
      ${kpi('cstop',`Khách dừng > ${STOP_CUSTOMER} ngày`,fmt(d.customers.stopped.length),`tính đến ${dmy(ref)}`,d.customers.stopped.length?'warn':'')}
      ${kpi('pnew','Mã hàng mới',fmt(d.products.fresh.length),'lần đầu nhập / bán')}
      ${kpi('pstop',`Mã dừng bán > ${STOP_PRODUCT} ngày`,fmt(d.products.stopped.length),`tính đến ${dmy(ref)}`,d.products.stopped.length?'warn':'')}
    </div>
    ${list('cnew',d.customers.fresh,r=>`<div class="rp-li rp-tap" data-rp-cust="${esc(r.key)}"><span><b>${esc(r.name)}</b><small>${esc(r.code)}</small></span><em>mua đầu ${dmy(r.first)}</em></div>`)}
    ${list('cstop',d.customers.stopped,r=>`<div class="rp-li rp-tap" data-rp-cust="${esc(r.key)}"><span><b>${esc(r.name)}</b><small>${esc(r.code)}${r.phone?' · '+esc(r.phone):''}</small></span><em>mua cuối ${dmy(r.lastAny)}</em></div>`)}
    ${list('pnew',d.products.fresh,r=>`<div class="rp-li rp-tap" data-rp-prod="${esc(r.code)}"><span><b>${esc(r.code)}</b><small>${esc(r.name)}</small></span><em>${dmy(r.first)}</em></div>`)}
    ${list('pstop',d.products.stopped,r=>`<div class="rp-li rp-tap" data-rp-prod="${esc(r.code)}"><span><b>${esc(r.code)}</b><small>${esc(r.name)}</small></span><em>bán cuối ${dmy(r.lastSale)}</em></div>`)}
    <p class="rp-note">Khách dừng mua: có mua trong ${LOOKBACK_CUSTOMER} ngày trước nhưng không mua ${STOP_CUSTOMER} ngày gần nhất. Mã dừng bán: có bán trong ${LOOKBACK_PRODUCT} ngày trước nhưng không bán ${STOP_PRODUCT} ngày gần nhất. ${ui.space==='*'?'"Tất cả" gồm cả sổ chung (Sổ quỹ).':'Phiếu thu ghi ở sổ chung không thuộc riêng kho nào: xem ở "Tất cả".'}</p>
    <div class="rp-tabs"><button type="button" data-rp-tab="customers" class="${ui.tab==='customers'?'on':''}">Khách hàng</button><button type="button" data-rp-tab="stock" class="${ui.tab==='stock'?'on':''}">Tồn kho</button></div>
    ${ui.tab?`<div class="rp-tools"><input type="search" data-rp-search placeholder="${ui.tab==='customers'?'Tìm khách, mã KH…':'Tìm mã hàng, tên…'}" value="${esc(ui.search)}"><label class="rp-check"><input type="checkbox" data-rp-active ${ui.active?'checked':''}> Có số dư / phát sinh</label></div>
    <div id="rp-table">${ui.tab==='customers'?customerTable(d):stockTable(d,from,to)}</div>`:'<p class="rp-note">Bấm "Khách hàng" hoặc "Tồn kho" để mở báo cáo chi tiết.</p>'}`;
    bind();
  };
  const customerTable=d=>{
    const q=fold(ui.search);let rows=d.debt.rows.filter(r=>(!ui.active||r.opening||r.increase||r.decrease||r.closing)&&(!q||fold(r.name+' '+r.code+' '+r.phone).includes(q)));
    rows=rows.sort((a,b)=>ui.sort==='name'?String(a.name).localeCompare(b.name,'vi'):b[ui.sort]-a[ui.sort]);
    const sum=k=>rows.reduce((n,r)=>n+r[k],0);
    return `<div class="rp-sum"><div><span>Đầu kỳ</span><b>${short(sum('opening'))}</b></div><div><span>Tăng</span><b>${short(sum('increase'))}</b></div><div><span>Giảm</span><b>${short(sum('decrease'))}</b></div><div><span>Cuối kỳ</span><b>${short(sum('closing'))}</b></div></div>
    <div class="rp-sort">Xếp theo ${[['closing','Nợ cuối'],['increase','Tăng'],['decrease','Giảm'],['name','Tên']].map(([k,t])=>`<button type="button" data-rp-sort="${k}" class="${ui.sort===k?'on':''}">${t}</button>`).join('')}<span>${fmt(rows.length)} khách</span></div>
    ${rows.slice(0,ui.limit).map(r=>`<article class="rp-row rp-tap" data-rp-cust="${esc(r.key)}"><header><b>${esc(r.name)}</b><small>${esc(r.code)} ›</small></header><div class="rp-nums"><div><span>Đầu kỳ</span>${fmt(r.opening)}</div><div><span>Tăng</span>${fmt(r.increase)}</div><div><span>Giảm</span>${fmt(r.decrease)}</div><div class="end"><span>Cuối kỳ</span>${fmt(r.closing)}</div></div></article>`).join('')||'<p class="muted">Không có khách nào.</p>'}
    ${rows.length>ui.limit?`<button type="button" class="btn outline rp-more" data-rp-more>Xem thêm (${fmt(rows.length-ui.limit)})</button>`:''}`;
  };
  const stockTable=(d,from,to)=>{
    d.stock??=stockReport(d.sel,from,to);
    const q=fold(ui.search),multi=d.sel.length>1;
    const rows=d.stock.filter(r=>(!ui.active||r.opening||r.input||r.sold||r.other)&&(!q||fold(r.code+' '+r.name).includes(q)));
    const sum=k=>rows.reduce((n,r)=>n+r[k],0);
    return `<div class="rp-sum"><div><span>Đầu kỳ</span><b>${fmt(sum('opening'))}</b></div><div><span>Nhập</span><b>${fmt(sum('input'))}</b></div><div><span>Xuất</span><b>${fmt(sum('sold')+sum('other'))}</b></div><div><span>Cuối kỳ</span><b>${fmt(sum('closing'))}</b></div></div>
    <div class="rp-sort"><span>${fmt(rows.length)} mã hàng · số lượng cộng mọi đơn vị tính</span></div>
    ${rows.slice(0,ui.limit).map(r=>`<article class="rp-row rp-tap" data-rp-prod="${esc(r.code)}"><header><b>${esc(r.code)} ›</b><small>${esc(r.name)}${multi?' · '+esc(r.spaceName):''} · ${esc(r.unit)}</small></header><div class="rp-nums"><div><span>Đầu kỳ</span>${fmt(r.opening)}</div><div><span>Nhập</span>${fmt(r.input)}</div><div><span>Xuất</span>${fmt(r.sold+r.other)}${r.other?`<i>bán ${fmt(r.sold)}</i>`:''}</div><div class="end ${r.closing<0?'neg':''}"><span>Cuối kỳ</span>${fmt(r.closing)}</div></div></article>`).join('')||'<p class="muted">Không có mã hàng nào.</p>'}
    ${rows.length>ui.limit?`<button type="button" class="btn outline rp-more" data-rp-more>Xem thêm (${fmt(rows.length-ui.limit)})</button>`:''}`;
  };
  const bind=()=>{
    root.querySelector('[data-rp-retry]')?.addEventListener('click',()=>{ui.arch=null;draw()});
    root.querySelectorAll('[data-rp-kind]').forEach(b=>b.onclick=()=>{ui.preset='';ui.kind=b.dataset.rpKind;ui.value=currentValue(ui.kind,today);ui.open='';draw()});
    const sel=root.querySelector('[data-rp-value]');if(sel)sel.onchange=e=>{ui.value=e.target.value;draw()};
    root.querySelectorAll('[data-rp-quick]').forEach(b=>b.onclick=()=>{const r=quickRange(b.dataset.rpQuick,today,periodRange(ui.kind,ui.value));ui.preset=b.dataset.rpQuick;ui.kind=r.kind;ui.value=r.value;ui.open='';draw()});
    const f=root.querySelector('[data-rp-from]'),t=root.querySelector('[data-rp-to]');
    if(f&&t){const go=()=>{let a=f.value,z=t.value;if(!a||!z)return;if(a>z)[a,z]=[z,a];ui.preset='custom';ui.value=`${a}|${z}`;draw()};f.onchange=go;t.onchange=go}
    root.querySelectorAll('[data-rp-space]').forEach(b=>b.onclick=()=>{ui.space=b.dataset.rpSpace;ui.open='';draw()});
    root.querySelectorAll('[data-rp-open]').forEach(b=>b.onclick=()=>{const id=b.dataset.rpOpen;ui.open=ui.open===id?'':id;draw()});
    root.querySelectorAll('[data-rp-tab]').forEach(b=>b.onclick=()=>{ui.tab=ui.tab===b.dataset.rpTab?'':b.dataset.rpTab;ui.search='';ui.limit=40;draw()}); // bấm lại thì đóng
    const act=root.querySelector('[data-rp-active]');if(act)act.onchange=e=>{ui.active=e.target.checked;ui.limit=40;draw()};
    const search=root.querySelector('[data-rp-search]');
    if(search)search.oninput=()=>{ui.search=search.value;ui.limit=40;const t=root.querySelector('#rp-table');const {from,to}=periodRange(ui.kind,ui.value);t.innerHTML=ui.tab==='customers'?customerTable(ui.data):stockTable(ui.data,from,to);bindTable()};
    bindTable();
  };
  const bindTable=()=>{
    const {from,to,label}=periodRange(ui.kind,ui.value);
    root.querySelectorAll('[data-rp-cust]').forEach(b=>b.onclick=()=>openConsolidatedDebt({...c,readonly:true,loadAllSpaces:async()=>ui.srcSpaces||all},b.dataset.rpCust,{from,to}));
    root.querySelectorAll('[data-rp-prod]').forEach(b=>b.onclick=()=>openProductPopup(ui.data.sel,b.dataset.rpProd,from,to,label+' · '+(ui.space==='*'?'Tất cả kho':warehouses.find(w=>w.id===ui.space)?.name||'')));
    root.querySelectorAll('#rp-table [data-rp-sort]').forEach(b=>b.onclick=()=>{ui.sort=b.dataset.rpSort;draw()});
    root.querySelector('#rp-table [data-rp-more]')?.addEventListener('click',()=>{ui.limit+=60;draw()});
  };
  draw();
}
