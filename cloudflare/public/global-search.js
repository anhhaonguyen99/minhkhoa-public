// Tìm kiếm chung (nút kính lúp trên thanh trên cùng, phím tắt Ctrl+K hoặc "/"):
// tab Hoá đơn · Hàng hoá · Khách hàng · Chứng từ, tìm không dấu trong dữ liệu kho đang mở.
// Hoá đơn còn tìm thêm trong hoá đơn phần mềm cũ theo số hoá đơn. Bấm một dòng để mở chi tiết.
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fold=v=>String(v??'').normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/gi,'d').toLowerCase();
const NF=new Intl.NumberFormat('vi-VN'),fmt=n=>NF.format(Math.round(Number(n||0)));
const when=d=>{const t=Date.parse(d.soldAt||d.createdAt||'');if(Number.isNaN(t))return d.date?d.date.split('-').reverse().join('/'):'';const v=new Date(t+7*3600e3).toISOString();return `${v.slice(8,10)}/${v.slice(5,7)}/${v.slice(0,4)} ${v.slice(11,16)}`};
const TABS=[['orders','Hoá đơn'],['products','Hàng hoá'],['customers','Khách hàng'],['docs','Chứng từ']];
const LIMIT=50;
// Số bên phải mỗi dòng: tồn kho hiện tại (hàng hoá), công nợ phải thu hiện tại (khách), tổng tiền / số lượng (chứng từ).
function stockText(p){if(!ctx.stockOf)return '';const q=ctx.stockOf(p);return q==null?'':`<small>Tồn</small> ${esc(fmtQ(q))} ${esc(p.unit||'')}`}
function debtText(c){if(!ctx.debtOf)return '';const v=ctx.debtOf(c.id);return v?`<small>Nợ</small> ${fmt(v)}`:'<small>Nợ</small> 0'}
function docTotal(d){if(d.amount!=null)return fmt(d.amount);const ls=d.lines||[];if(!ls.length)return '';
  const qty=ls.reduce((n,l)=>n+Number(l.qty||0),0),money=ls.reduce((n,l)=>n+Number(l.qty||0)*Number(l.unitPrice||l.unitCost||l.price||0)-Number(l.discount||0),0);
  return (money?fmt(money):'')+`<small class="gs-sub">SL ${esc(fmtQ(qty))}</small>`}
const fmtQ=n=>new Intl.NumberFormat('vi-VN',{maximumFractionDigits:3}).format(Number(n||0));

let ctx=null,tab='orders',term='';

export function installGlobalSearch(c){
  ctx=c;const bar=document.querySelector('.topbar');if(!bar||bar.querySelector('#gs-open'))return;
  const b=document.createElement('button');b.type='button';b.id='gs-open';b.className='gs-open';b.setAttribute('aria-label','Tìm kiếm');
  b.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><span class="gs-open-text">Tìm hoá đơn, hàng hoá, khách hàng…</span><kbd>Ctrl K</kbd>';
  b.onclick=()=>openSearch();(bar.querySelector('.shop-pill')||null)?bar.insertBefore(b,bar.querySelector('.shop-pill')):bar.append(b);
  document.addEventListener('keydown',e=>{const typing=/^(input|textarea|select)$/i.test(e.target?.tagName||'')||e.target?.isContentEditable;
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'||(!typing&&e.key==='/')){if(document.body.classList.contains('cloud-loading'))return;e.preventDefault();openSearch()}});
}

function results(){
  const s=ctx.getState(),q=fold(term.trim()),has=x=>!q||fold(x).includes(q);
  const cust=new Map((s.customers||[]).map(c=>[c.id,c])),prod=new Map((s.products||[]).map(p=>[p.id,p]));
  const T=d=>Date.parse(d.soldAt||d.createdAt||'')||Date.parse((d.date||'')+'T00:00:00Z')||0;
  if(tab==='orders'){const list=(s.orders||[]).filter(o=>has(`${o.orderNo} ${cust.get(o.customerId)?.name||o.customerName||''} ${cust.get(o.customerId)?.phone||''}`)).sort((a,b)=>T(b)-T(a));
    return {total:list.length,items:list.slice(0,LIMIT).map(o=>{const ls=o.lines||[],first=ls[0],p=prod.get(first?.productId);
      return {kind:'order',id:o.id,title:cust.get(o.customerId)?.name||o.customerName||'Khách lẻ',right:fmt(o.total??ls.reduce((n,l)=>n+Number(l.qty||0)*Number(l.unitPrice||0),0)),sub:`${when(o)} · ${o.orderNo}${o.status==='cancelled'?' · Đã huỷ':''}`,more:first?`${p?.name||p?.code||''} x${fmt(first.qty)}${ls.length>1?` · +${ls.length-1} mặt hàng khác`:''}`:''}})}}
  if(tab==='products'){const list=(s.products||[]).filter(p=>has(`${p.code} ${p.name} ${(p.aliases||[]).join(' ')}`)).sort((a,b)=>String(a.code).localeCompare(String(b.code),'vi',{numeric:true}));
    return {total:list.length,items:list.slice(0,LIMIT).map(p=>({kind:'product',id:p.id,title:p.name||p.code,right:stockText(p),sub:`${p.code} · ${p.unit||''}${p.discontinued?' · Ngừng KD':''}`,more:p.group||''}))}}
  if(tab==='customers'){const list=(s.customers||[]).filter(c=>has(`${c.code} ${c.name} ${c.phone||''} ${c.address||''}`)).sort((a,b)=>String(a.name).localeCompare(String(b.name),'vi'));
    return {total:list.length,items:list.slice(0,LIMIT).map(c=>({kind:'customer',id:c.id,title:c.name,right:debtText(c),sub:[c.code,c.phone].filter(Boolean).join(' · '),more:c.address||''}))}}
  const label=d=>d.kind==='receipt'?'Phiếu thu':d.kind==='payment'?'Phiếu chi':d.returnOrderId||d.returnSource?'Trả hàng':d.type==='receipt'?'Nhập hàng':d.type==='issue'?'Xuất kho':'Chứng từ';
  const docs=[...(s.inventoryDocs||[]),...(s.cashVouchers||[])].filter(d=>has(`${d.docNo||d.no||''} ${d.supplier||d.party||''} ${cust.get(d.customerId)?.name||''} ${d.note||''}`)).sort((a,b)=>T(b)-T(a));
  return {total:docs.length,items:docs.slice(0,LIMIT).map(d=>({kind:'doc',id:d.id,title:cust.get(d.customerId)?.name||d.supplier||d.party||label(d),right:docTotal(d),sub:`${when(d)} · ${d.docNo||d.no||''} · ${label(d)}${d.status==='cancelled'?' · Đã huỷ':''}`,more:d.note||''}))};
}

function openSearch(){
  document.querySelector('.gs-overlay')?.remove();
  const root=document.createElement('div');root.className='gs-overlay';root.setAttribute('role','dialog');root.setAttribute('aria-label','Tìm kiếm');
  root.innerHTML=`<div class="gs-panel"><div class="gs-top"><label class="gs-box"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="search" id="gs-input" autocomplete="off" enterkeyhint="search"></label><button type="button" class="gs-cancel">Huỷ</button></div>
    <div class="gs-tabs" role="tablist">${TABS.map(([k,l])=>`<button type="button" role="tab" data-gs-tab="${k}">${l}</button>`).join('')}</div><div class="gs-list" aria-live="polite"></div></div>`;
  document.body.append(root);document.body.classList.add('gs-on');
  const input=root.querySelector('#gs-input'),list=root.querySelector('.gs-list');let timer=0,old=0;
  const close=()=>{root.remove();document.body.classList.remove('gs-on')};
  root.querySelector('.gs-cancel').onclick=close;root.onclick=e=>{if(e.target===root)close()};root.onkeydown=e=>{if(e.key==='Escape'){e.stopPropagation();close()}};
  const placeholder={orders:'Số hoá đơn, tên hoặc SĐT khách',products:'Mã hoặc tên hàng',customers:'Mã, tên, SĐT hoặc địa chỉ khách',docs:'Số chứng từ, NCC, ghi chú'};
  const draw=()=>{input.placeholder=placeholder[tab];root.querySelectorAll('[data-gs-tab]').forEach(b=>b.classList.toggle('on',b.dataset.gsTab===tab));
    const r=results(),me=++old;
    list.innerHTML=(r.items.length?`<p class="gs-count">${r.total>LIMIT?`${fmt(LIMIT)} / ${fmt(r.total)} kết quả — gõ thêm để thu hẹp`:`${fmt(r.total)} kết quả`}</p>`:'')+
      r.items.map((x,i)=>`<button type="button" class="gs-item" data-gs-i="${i}"><span class="gs-l"><b>${esc(x.title)}</b><small>${esc(x.sub)}</small>${x.more?`<small class="gs-more">${esc(x.more)}</small>`:''}</span>${x.right?`<span class="gs-r">${x.right}</span>`:''}</button>`).join('')+
      (!r.items.length?`<div class="gs-empty"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><p>${term.trim()?'Không tìm thấy trong kho đang mở.':'Chọn mục phía trên rồi gõ để tìm.'}</p></div>`:'');
    list.querySelectorAll('[data-gs-i]').forEach(b=>b.onclick=()=>{const x=r.items[Number(b.dataset.gsI)];close();ctx.open(x.kind,x.id)});
    // Hoá đơn phần mềm cũ: tìm theo số hoá đơn (≥ 4 ký tự) trên máy chủ.
    if(tab==='orders'&&ctx.history&&term.trim().length>=4&&r.total<5){const q=term.trim();
      ctx.history.query({invoiceNo:q,limit:10,count:false}).then(rows=>{if(me!==old||!root.isConnected||!rows.length)return;list.querySelector('.gs-empty')?.remove();
        list.insertAdjacentHTML('beforeend',`<p class="gs-count">Hoá đơn phần mềm cũ</p>`+rows.map((h,i)=>`<button type="button" class="gs-item" data-gs-h="${i}"><span class="gs-l"><b>${esc(h.customer_name||'Khách lẻ')}</b><small>${esc(when({soldAt:h.sold_at}))} · ${esc(h.invoice_no)} · HĐ cũ</small></span><span class="gs-r">${fmt(h.invoice_total??h.total)}</span></button>`).join(''));
        list.querySelectorAll('[data-gs-h]').forEach(b=>b.onclick=()=>{close();ctx.openHistory(rows[Number(b.dataset.gsH)])})}).catch(()=>{})}
  };
  root.querySelectorAll('[data-gs-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.gsTab;draw();input.focus()});
  input.value=term;input.oninput=()=>{term=input.value;clearTimeout(timer);timer=setTimeout(draw,150)};
  draw();setTimeout(()=>{input.focus();input.select()},30);
}
