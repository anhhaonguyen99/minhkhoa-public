// Chi tiết bán hàng (trang Chứng từ): mỗi dòng hàng của hoá đơn bán và phiếu trả hàng,
// lọc theo khoảng ngày, khách hàng, kho; xuất Excel. Chỉ đọc dữ liệu, không ghi gì.
// Phiếu trả: số lượng ghi vào cột "SL trả lại", thành tiền âm. Bỏ qua chứng từ đã huỷ.
import {modal} from './compact-ui.js';
import {sumRow} from './table-tools.js';

const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num=v=>Number(v||0);
const NF=new Intl.NumberFormat('vi-VN'),fmt=v=>NF.format(Math.round(num(v)*1000)/1000);
const dmy=d=>/^\d{4}-\d{2}-\d{2}$/.test(String(d||''))?`${d.slice(8,10)}/${d.slice(5,7)}/${d.slice(0,4)}`:'';
const fold=s=>String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/đ/gi,'d').toLowerCase().trim();
export const HEAD=['Ngày','Loại chứng từ','Số phiếu','Mã hàng','Diễn giải','Khách hàng','Đơn vị','Số lượng','Đơn giá','Thành tiền','SL trả lại','Tên kho','Ghi chú'];
const isReturn=d=>!!(d.returnOrderId||d.returnSource);
const stamp=d=>String(d.soldAt||d.createdAt||'');

// space: {name, data}. Trả về các dòng [ngày ISO, loại, số, mã, diễn giải, khách, ĐVT, SL, giá, tiền, SL trả, kho, ghi chú].
export function detailRows(spaces,{from='',to='',customer=''}={}){
  const out=[],key=fold(customer);
  for(const sp of spaces){
    const s=sp.data||{},products=new Map((s.products||[]).map(p=>[p.id,p])),customers=new Map((s.customers||[]).map(c=>[c.id,c]));
    const take=d=>d.status!=='cancelled'&&(!from||d.date>=from)&&(!to||d.date<=to);
    const who=d=>customers.get(d.customerId)?.name||'';
    const match=d=>!key||fold(who(d)).includes(key)||fold(customers.get(d.customerId)?.code).includes(key);
    for(const o of (s.orders||[]).filter(o=>take(o)&&match(o)))for(const l of o.lines||[]){
      const p=products.get(l.productId),price=num(l.unitPrice);
      out.push({t:o.date+stamp(o),id:o.id,sp:sp.id,row:[o.date,'Bán hàng',o.orderNo||'',p?.code||'',l.label||p?.printName||p?.name||'',who(o),p?.unit||'',num(l.qty),price,num(l.qty)*price,'',sp.name||'',l.note||'']});
    }
    for(const d of (s.inventoryDocs||[]).filter(d=>isReturn(d)&&take(d)&&match(d)))for(const l of d.lines||[]){
      const p=products.get(l.productId),price=num(l.unitPrice??l.unitCost),amount=l.creditAmount!==undefined?num(l.creditAmount):num(l.qty)*price;
      out.push({t:d.date+stamp(d),id:d.id,sp:sp.id,row:[d.date,'Trả hàng',d.docNo||'',p?.code||'',l.label||p?.printName||p?.name||'',who(d),p?.unit||'','',price,-amount,num(l.qty),sp.name||'',l.note||'']});
    }
  }
  return out.sort((a,b)=>b.t.localeCompare(a.t)).map(x=>Object.assign(x.row,{docId:x.id,spaceId:x.sp}));
}

const SHOW=8000;
// c: {getState, now, name, scope, loadAllSpaces?, spaceCount, openDoc?(spaceId,docId,spaces)}
// full: mở cả màn hình (tab trình duyệt riêng).
export function openSalesDetail(c,full=false){
  const today=c.now(),m=modal('Chi tiết bán hàng');
  m.root.querySelector('.commerce-dialog').classList.add('sales-detail-dialog');m.root.classList.add('sd-host');if(full)m.root.classList.add('sd-full');
  const ui={from:today.slice(0,8)+'01',to:today,customer:'',all:false};let others=null,loading=false,error='';
  const spaces=()=>ui.all&&others?others.map(sp=>sp.id===c.scope?{...sp,name:c.name,data:c.getState()}:sp):[{id:c.scope,name:c.name,data:c.getState()}];
  const names=()=>[...new Set(spaces().flatMap(sp=>(sp.data?.customers||[]).map(x=>x.name).filter(Boolean)))].sort((a,b)=>a.localeCompare(b,'vi'));
  const draw=()=>{
    const rows=loading?[]:detailRows(spaces(),ui);
    m.body.innerHTML=`<div class="sd-filters"><label>Từ ngày<input type="date" data-sd="from" value="${esc(ui.from)}"></label><label>Đến ngày<input type="date" data-sd="to" value="${esc(ui.to)}"></label>
      <label class="sd-customer">Khách hàng<input data-sd="customer" list="sd-customers" placeholder="Tất cả khách hàng" value="${esc(ui.customer)}"><datalist id="sd-customers">${names().map(n=>`<option value="${esc(n)}">`).join('')}</datalist></label>
      ${c.loadAllSpaces&&c.spaceCount>1?`<label>Kho<select data-sd="all"><option value="">${esc(c.name||'Kho đang mở')}</option><option value="1" ${ui.all?'selected':''}>Tất cả kho</option></select></label>`:''}
      <button type="button" class="btn primary" data-sd-view>Xem</button><button type="button" class="btn outline" data-sd-excel ${rows.length?'':'disabled'}>Xuất Excel</button></div>
      ${error?`<p class="cloud-error">${esc(error)}</p>`:''}
      <p class="muted">${loading?'Đang tải số liệu các kho…':`${fmt(rows.length)} dòng · bấm tiêu đề cột để sắp xếp, nút ⏷ để lọc như Excel; Xuất Excel lấy đúng các dòng đang lọc${rows.length>SHOW?` · bảng hiện ${fmt(SHOW)} dòng mới nhất (bỏ lọc cột thì file có đủ ${fmt(rows.length)} dòng)`:''}`}</p>
      <div class="commerce-table sd-table"><table class="data-table" data-tt="sales-detail"><thead>${sumRow([null,null,null,null,null,null,null,'qty',null,'money','qty',null,null])}<tr>${HEAD.map((h,i)=>`<th class="${[7,8,9,10].includes(i)?'money':''}" ${i===9?'data-sum="money"':i===7||i===10?'data-sum="qty"':''}>${h}</th>`).join('')}</tr></thead><tbody>${rows.slice(0,SHOW).map((r,n)=>`<tr data-sd-i="${n}" class="${r[1]==='Trả hàng'?'sd-return':''}">${r.map((v,i)=>`<td class="${[7,8,9,10].includes(i)?'money':''}">${i===0?dmy(v):i===2&&c.openDoc?`<button type="button" class="link-btn" data-sd-doc="${n}">${esc(v)}</button>`:[7,8,9,10].includes(i)?(v===''?'':fmt(v)):esc(v)}</td>`).join('')}</tr>`).join('')||`<tr><td colspan="13">${loading?'':'Không có chứng từ bán / trả trong khoảng này.'}</td></tr>`}</tbody></table></div>`;
    const val=k=>m.body.querySelector(`[data-sd="${k}"]`);
    const apply=async()=>{
      const from=val('from').value,to=val('to').value;if(from&&to&&from>to){error='Từ ngày phải trước đến ngày.';return draw()}
      Object.assign(ui,{from,to,customer:val('customer').value.trim(),all:!!val('all')?.value});error='';
      if(ui.all&&!others){loading=true;draw();try{others=await c.loadAllSpaces()}catch(e){error='Không tải được số liệu các kho: '+(e.message||e);ui.all=false}loading=false}
      draw();
    };
    m.body.querySelector('[data-sd-view]').onclick=apply;
    // Bấm số phiếu: mở cửa sổ chứng từ (sửa / huỷ được nếu là kho đang mở); lưu xong thì vẽ lại bảng.
    m.body.querySelector('tbody').addEventListener('click',e=>{const b=e.target.closest('[data-sd-doc]');if(!b)return;e.stopPropagation();const r=rows[Number(b.dataset.sdDoc)];c.openDoc(r.spaceId,r.docId,spaces())});
    val('customer').onkeydown=e=>{if(e.key==='Enter')apply()};
    m.body.querySelector('[data-sd-excel]').onclick=()=>{
      if(!window.XLSX)return c.toast?.('Chưa tải được bộ xuất Excel. Kiểm tra mạng rồi thử lại.');
      // Đang lọc cột (⏷): chỉ xuất các dòng còn hiện sau lọc, theo thứ tự đang sắp xếp.
      const trs=[...m.body.querySelectorAll('tbody tr[data-sd-i]')],filtered=trs.some(tr=>tr.hasAttribute('data-tt-out'));
      const picked=filtered?trs.filter(tr=>!tr.hasAttribute('data-tt-out')).map(tr=>rows[Number(tr.dataset.sdI)]):[...trs.map(tr=>rows[Number(tr.dataset.sdI)]),...rows.slice(trs.length)];
      const aoa=[HEAD,...picked.map(r=>[dmy(r[0]),...r.slice(1)])],ws=window.XLSX.utils.aoa_to_sheet(aoa);
      ws['!cols']=[11,11,14,14,30,26,8,10,12,14,10,12,24].map(wch=>({wch}));
      const book=window.XLSX.utils.book_new();window.XLSX.utils.book_append_sheet(book,ws,'Chi tiet ban hang');
      window.XLSX.writeFile(book,`ChiTietBanHang${ui.all?'_TatCaKho':c.scope?'_'+c.scope:''}_${ui.from||'dau'}_${ui.to||'nay'}.xlsx`);
    };
  };
  // App vẽ lại sau mỗi lần lưu / đồng bộ: vẽ lại bảng (gom các lần gọi sát nhau).
  let timer=0;m.root.__sdRedraw=()=>{clearTimeout(timer);timer=setTimeout(()=>{if(m.root.isConnected&&!loading){const y=m.body.querySelector('.sd-table')?.scrollTop||0;draw();const t=m.body.querySelector('.sd-table');if(t)t.scrollTop=y}},400)};
  draw();
}
