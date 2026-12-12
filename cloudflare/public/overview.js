// Trang "Tổng quan" gọn cho mọi nhân viên: 2 biểu đồ cột (doanh thu, số lượng bán) theo kho và theo
// thời gian. Số liệu tổng hợp ngay trên máy chủ (hàm SQL mk_sales_series, mỗi kho một lần gọi, vài chục
// dòng), không tải dữ liệu các kho về máy. Chỉ đọc. Admin có nút mở báo cáo chi tiết (report-page.js).
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const NF=new Intl.NumberFormat('vi-VN'),fmt=n=>NF.format(Math.round(Number(n||0)));
const short=n=>{const a=Math.abs(n);return a>=1e9?(n/1e9).toFixed(a>=1e10?0:1).replace('.',',')+' tỷ':a>=1e6?(n/1e6).toFixed(a>=1e7?0:1).replace('.',',')+' tr':a>=1e3?Math.round(n/1e3)+' k':fmt(n)};
// Màu theo kho, cố định (không đổi khi lọc). Đã kiểm tra phân biệt được với người mù màu.
const KHO=[['giay','Kho giấy','#257de0'],['nep','Kho nẹp','#f47230'],['khac','Kho khác','#00b894']];
const PERIODS=[['today','Hôm nay'],['7d','7 ngày qua'],['month','Tháng này'],['lastmonth','Tháng trước'],['year','Năm nay']];
const pad=n=>String(n).padStart(2,'0');
const iso=d=>`${d.getUTCFullYear()}-${pad(d.getUTCMonth()+1)}-${pad(d.getUTCDate())}`;
const addDays=(s,n)=>{const d=new Date(s+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return iso(d)};
function rangeOf(key,today){
  const y=Number(today.slice(0,4)),m=Number(today.slice(5,7));
  if(key==='today')return {from:today,to:today,by:'day'};
  if(key==='7d')return {from:addDays(today,-6),to:today,by:'day'};
  if(key==='lastmonth'){const py=m===1?y-1:y,pm=m===1?12:m-1,last=new Date(Date.UTC(py,pm,0)).getUTCDate();return {from:`${py}-${pad(pm)}-01`,to:`${py}-${pad(pm)}-${pad(last)}`,by:'day'}}
  if(key==='year')return {from:`${y}-01-01`,to:today,by:'month'};
  return {from:today.slice(0,8)+'01',to:today,by:'day'};
}
function buckets(r){
  const out=[];
  if(r.by==='month'){for(let d=r.from.slice(0,7);d<=r.to.slice(0,7);){out.push([d,'T'+Number(d.slice(5))]);const [yy,mm]=d.split('-').map(Number);d=mm===12?`${yy+1}-01`:`${yy}-${pad(mm+1)}`}}
  else for(let d=r.from;d<=r.to;d=addDays(d,1))out.push([d,String(Number(d.slice(8)))]);
  return out;
}

let recvCache=null;
const cache=new Map(); // spaceId|from|to -> {at, promise}
function series(c,id,from,to,fresh){
  const k=id+'|'+from+'|'+to,hit=cache.get(k);
  if(hit&&!fresh&&Date.now()-hit.at<60000)return hit.promise;
  const promise=c.salesSeries(id,from,to);cache.set(k,{at:Date.now(),promise});promise.catch(()=>cache.delete(k));return promise;
}

const ui={period:'today',hide:new Set(),unit:''};
export function overviewPage(c){return `<section class="page ov-page"><div class="page-head"><div><h1>Tổng quan</h1><p>Doanh thu và số lượng bán theo kho</p></div>${['admin','report'].includes(c.role)?'<div class="page-actions"><button type="button" class="btn outline" data-ov-full>Báo cáo chi tiết</button></div>':''}</div><div id="ov-root"><div class="report-loading"><span class="spinner"></span> Đang tải…</div></div></section>`}

export function bindOverview(c){
  const root=document.querySelector('#ov-root');if(!root)return;
  const today=c.now(),khos=KHO.filter(([id])=>(c.spaceIds||[c.scope]).includes(id));
  let token=0,last=null,recv=null,recvErr='';
  // Tổng phải thu (hàm SQL mk_receivable, mỗi sổ một lần gọi): tải riêng, không chặn biểu đồ.
  const loadRecv=fresh=>{if(!c.receivable)return;const ids=(c.spaceIds||[c.scope]);
    if(!fresh&&recvCache&&Date.now()-recvCache.at<60000){recv=recvCache.v;return}
    Promise.all(ids.map(id=>c.receivable(id).catch(e=>{recvErr=e.message||String(e);return []}))).then(list=>{const m=new Map();for(const rows of list)for(const x of rows||[])m.set(x.kho,(m.get(x.kho)||0)+Number(x.amount||0));recv=m;recvCache={at:Date.now(),v:m};if(last&&root.isConnected)draw(...last)})};
  loadRecv();
  const load=async fresh=>{if(fresh)loadRecv(true);
    const me=++token,r=rangeOf(ui.period,today);
    root.querySelector('.ov-charts')?.classList.add('is-loading');
    if(!c.salesSeries){root.innerHTML='<p class="cloud-error">Chưa kết nối máy chủ.</p>';return}
    try{
      const rows=await Promise.all(khos.map(([id])=>series(c,id,r.from,r.to,fresh).then(x=>[id,x||[]])));
      if(me===token&&root.isConnected)draw(r,new Map(rows));
    }catch(e){if(me===token)root.innerHTML=`<p class="cloud-error">Không tải được số liệu: ${esc(e.message||e)}</p>`}
  };
  const draw=(r,data)=>{last=[r,data];
    const bs=buckets(r),key=d=>r.by==='month'?String(d).slice(0,7):String(d).slice(0,10);
    const rev=new Map(),qty=new Map(),totals=new Map();
    for(const [id,rows] of data)for(const x of rows){
      const b=key(x.day),t=totals.get(id)||{rev:0,qty:new Map()};totals.set(id,t);
      if(x.unit===null||x.unit===undefined){const v=Number(x.revenue||0);rev.set(id+'|'+b,(rev.get(id+'|'+b)||0)+v);t.rev+=v}
      else{const v=Number(x.qty||0);qty.set(id+'|'+x.unit+'|'+b,(qty.get(id+'|'+x.unit+'|'+b)||0)+v);t.qty.set(x.unit,(t.qty.get(x.unit)||0)+v)}
    }
    const shown=khos.filter(([id])=>!ui.hide.has(id)),ut=new Map();
    for(const [id] of shown)for(const [u,v] of totals.get(id)?.qty||[])ut.set(u,(ut.get(u)||0)+v);
    const units=[...ut].filter(([,v])=>v).sort((a,b)=>b[1]-a[1]).map(([u])=>u);if(!units.includes(ui.unit))ui.unit=units[0]||'';
    const chart=(title,get,fmtAxis,unitLabel)=>{
      const cols=bs.map(([b,label])=>({b,label,parts:shown.map(([id,name,color])=>({id,name,color,v:get(id,b)}))}));
      const max=Math.max(0,...cols.map(c=>c.parts.reduce((n,p)=>n+Math.max(0,p.v),0)));
      const top=max>0?niceTop(max):1,step=Math.max(1,Math.ceil(cols.length/(cols.length>20?8:cols.length)));
      return `<figure class="ov-chart"><figcaption>${title}</figcaption><div class="ov-plot"><div class="ov-grid">${[1,.5,0].map(f=>`<span style="bottom:${f*100}%"><em>${fmtAxis(top*f)}</em></span>`).join('')}</div>
        <div class="ov-bars">${cols.map((col,i)=>{const sum=col.parts.reduce((n,p)=>n+p.v,0);return `<div class="ov-col" tabindex="0" data-tip="${esc(`<b>${r.by==='month'?'Tháng '+col.b.slice(5)+'/'+col.b.slice(0,4):col.b.slice(8)+'/'+col.b.slice(5,7)+'/'+col.b.slice(0,4)}</b>${col.parts.map(p=>`<span><i style="background:${p.color}"></i>${esc(p.name)}<b>${fmt(p.v)}${unitLabel}</b></span>`).join('')}${col.parts.length>1?`<span class="ov-tip-sum">Cộng<b>${fmt(sum)}${unitLabel}</b></span>`:''}`)}"><div class="ov-stack">${col.parts.filter(p=>p.v>0).map(p=>`<i style="height:${p.v/top*100}%;background:${p.color}"></i>`).join('')}</div><small>${i%step===0?esc(col.label):''}</small></div>`}).join('')}</div></div></figure>`;
    };
    const unitLabel=ui.unit?' '+ui.unit:'';
    root.innerHTML=`<div class="ov-filters"><div class="rp-quick">${PERIODS.map(([k,t])=>`<button type="button" data-ov-period="${k}" class="${ui.period===k?'on':''}">${t}</button>`).join('')}</div>
      ${khos.length>1?`<div class="ov-legend">${khos.map(([id,name,color])=>`<button type="button" data-ov-kho="${id}" class="${ui.hide.has(id)?'off':''}" aria-pressed="${!ui.hide.has(id)}"><i style="background:${color}"></i>${esc(name)}</button>`).join('')}</div>`:''}
      <button type="button" class="btn outline ov-refresh" data-ov-refresh title="Tải lại số mới nhất">↻</button></div>
      <table class="data-table ov-table"><thead><tr><th>Kho</th><th class="money">Doanh thu</th><th class="money">Số lượng</th></tr></thead><tbody>${shown.map(([id,name,color])=>{const t=totals.get(id);return `<tr><td><i class="ov-dot" style="background:${color}"></i>${esc(name)}</td><td class="money">${fmt(t?.rev)} ₫</td><td class="money">${t?[...t.qty].sort((a,b)=>b[1]-a[1]).map(([u,v])=>`${fmt(v)} ${esc(u)}`).join(' · '):'0'}</td></tr>`}).join('')}${shown.length>1?`<tr class="ov-total"><td>Cộng</td><td class="money">${fmt(shown.reduce((n,[id])=>n+(totals.get(id)?.rev||0),0))} ₫</td><td class="money">${units.map(u=>`${fmt(shown.reduce((n,[id])=>n+(totals.get(id)?.qty.get(u)||0),0))} ${esc(u)}`).join(' · ')}</td></tr>`:''}</tbody></table>
      ${recv?`<p class="ov-recv"><b>Tổng phải thu tất cả: ${fmt([...recv.values()].reduce((a,b)=>a+b,0))} ₫</b>${recvErr?' <small>(chưa đọc được một sổ)</small>':''}</p>`:'<p class="ov-recv muted">Đang tính tổng phải thu…</p>'}
      <div class="ov-charts">${chart('Doanh thu bán hàng (₫)',(id,b)=>rev.get(id+'|'+b)||0,short,' ₫')}
      <div class="ov-unit">${units.length>1?units.map(u=>`<button type="button" data-ov-unit="${esc(u)}" class="${u===ui.unit?'on':''}">${esc(u)}</button>`).join(''):''}</div>
      ${chart(`Số lượng bán${ui.unit?` (${esc(ui.unit)})`:''}`,(id,b)=>qty.get(id+'|'+ui.unit+'|'+b)||0,v=>short(v),unitLabel)}</div>
      <p class="muted ov-note">Doanh thu theo hoá đơn bán (chưa trừ hàng trả lại). Số lượng không tính dòng dịch vụ / PALLET. Rê chuột hoặc chạm vào cột để xem số.</p><div class="ov-tip" hidden></div>`;
    root.querySelectorAll('[data-ov-period]').forEach(b=>b.onclick=()=>{ui.period=b.dataset.ovPeriod;load()});
    root.querySelectorAll('[data-ov-kho]').forEach(b=>b.onclick=()=>{const id=b.dataset.ovKho;if(ui.hide.has(id))ui.hide.delete(id);else if(shown.length>1)ui.hide.add(id);draw(r,data)});
    root.querySelectorAll('[data-ov-unit]').forEach(b=>b.onclick=()=>{ui.unit=b.dataset.ovUnit;draw(r,data)});
    root.querySelector('[data-ov-refresh]').onclick=()=>load(true);
    const tip=root.querySelector('.ov-tip');
    const show=col=>{tip.innerHTML=col.dataset.tip;tip.hidden=false;const a=col.getBoundingClientRect(),h=root.getBoundingClientRect(),w=tip.offsetWidth;tip.style.left=Math.max(0,Math.min(h.width-w,a.left-h.left+a.width/2-w/2))+'px';tip.style.top=(a.top-h.top-tip.offsetHeight-6)+'px';root.querySelectorAll('.ov-col.on').forEach(x=>x.classList.remove('on'));col.classList.add('on')};
    root.querySelectorAll('.ov-col').forEach(col=>{col.onmouseenter=()=>show(col);col.onfocus=()=>show(col);col.onclick=()=>show(col);col.onmouseleave=()=>{tip.hidden=true;col.classList.remove('on')}});
  };
  load();
}
function niceTop(v){const p=10**Math.floor(Math.log10(v)),n=v/p;return (n<=1?1:n<=2?2:n<=2.5?2.5:n<=5?5:10)*p}
