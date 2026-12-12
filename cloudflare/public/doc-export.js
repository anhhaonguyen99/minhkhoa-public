// Xuất Excel đơn bán hàng, đơn trả hàng, đơn nhập hàng của kho đang mở (theo khoảng ngày).
// Cột đặt tên giống file KiotViet ("Danh sách chi tiết hoá đơn / trả hàng / nhập hàng") nên mở
// lại được bằng các màn nhập file của app. Chỉ đọc dữ liệu, không ghi gì.
import {modal} from './compact-ui.js';
import {exportPurchases} from './purchase-import-ui.js';

const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const n=v=>Number(v||0);
// "dd/mm/yyyy hh:mm:ss" giờ Việt Nam (UTC+7, không đổi giờ), đúng mẫu file KiotViet để nhập lại được.
export const vnStamp=t=>{const v=new Date(Date.parse(t)+7*3600e3).toISOString();return `${v.slice(8,10)}/${v.slice(5,7)}/${v.slice(0,4)} ${v.slice(11,19)}`};
const when=d=>{const t=d.soldAt||d.createdAt||'';return /T\d/.test(t)&&!Number.isNaN(Date.parse(t))?vnStamp(t):String(d.date||'').split('-').reverse().join('/')};
const inRange=(d,from,to)=>(!from||d.date>=from)&&(!to||d.date<=to);
const newest=(a,b)=>String(b.soldAt||b.createdAt||b.date).localeCompare(String(a.soldAt||a.createdAt||a.date));
const isReturn=d=>!!(d.returnOrderId||d.returnSource);

export const SALE_HEAD=['Mã hóa đơn','Thời gian','Mã khách hàng','Tên khách hàng','Tổng tiền hàng','Giảm giá hóa đơn','Khách cần trả','Khách đã trả','Ghi chú','Trạng thái','Mã hàng','Tên hàng','ĐVT','Ghi chú hàng hóa','Pallet','Số lượng','Giá bán','Thành tiền'];
export function saleRows(state,{from='',to=''}={}){
  const products=new Map((state.products||[]).map(p=>[p.id,p])),customers=new Map((state.customers||[]).map(c=>[c.id,c])),rows=[SALE_HEAD];
  for(const o of (state.orders||[]).filter(o=>inRange(o,from,to)).sort(newest)){
    const cu=customers.get(o.customerId),goods=(o.lines||[]).reduce((s,l)=>s+n(l.qty)*n(l.unitPrice),0),disc=n(o.discount),total=o.total??goods-disc;
    for(const l of o.lines||[]){const p=products.get(l.productId);
      rows.push([o.orderNo,when(o),cu?.code||'',cu?.name||'',goods,disc,n(total),n(o.paid),o.note||'',o.status==='cancelled'?'Đã hủy':'Hoàn thành',p?.code||'',l.label||p?.printName||p?.name||'',p?.unit||'',l.note||'',l.noPallet?'':l.palletCode||'',n(l.qty),n(l.unitPrice),n(l.qty)*n(l.unitPrice)]);
    }
  }
  return rows;
}

export const RETURN_HEAD=['Mã trả hàng','Thời gian','Mã khách hàng','Tên khách hàng','Mã hóa đơn','Lý do trả','Tổng tiền hàng trả','Cần trả khách','Đã trả khách','Ghi chú','Trạng thái','Mã hàng','Tên hàng','ĐVT','Ghi chú hàng hóa','Pallet','Số lượng','Giá bán','Thành tiền'];
export function returnRows(state,{from='',to=''}={}){
  const products=new Map((state.products||[]).map(p=>[p.id,p])),customers=new Map((state.customers||[]).map(c=>[c.id,c])),rows=[RETURN_HEAD];
  for(const d of (state.inventoryDocs||[]).filter(d=>isReturn(d)&&inRange(d,from,to)).sort(newest)){
    const cu=customers.get(d.customerId),price=l=>n(l.unitPrice??l.unitCost),goods=(d.lines||[]).reduce((s,l)=>s+n(l.qty)*price(l),0);
    for(const l of d.lines||[]){const p=products.get(l.productId);
      rows.push([d.docNo,when(d),cu?.code||'',cu?.name||'',d.returnOrderNo||d.refInvoice||'',d.returnReason||'',goods,n(d.creditAmount),n(d.refunded),d.note||'',d.status==='cancelled'?'Đã hủy':'Đã trả',p?.code||'',l.label||p?.printName||p?.name||'',p?.unit||'',l.note||'',l.noPallet?'':l.palletCode||'',n(l.qty),price(l),n(l.qty)*price(l)]);
    }
  }
  return rows;
}

function write(rows,sheet,file,widths){
  if(!window.XLSX)throw Error('Chưa tải được bộ xuất Excel.');
  const ws=window.XLSX.utils.aoa_to_sheet(rows);ws['!cols']=widths.map(wch=>({wch}));
  const book=window.XLSX.utils.book_new();window.XLSX.utils.book_append_sheet(book,ws,sheet);window.XLSX.writeFile(book,file);
}
const suffix=(name,from,to)=>`${name?'_'+name:''}${from?'_'+from:''}${to?'_'+to:''}.xlsx`;
export function exportSales(state,{name='',from='',to=''}={}){
  const rows=saleRows(state,{from,to});if(rows.length<2)throw Error('Không có hoá đơn bán nào'+(from||to?' trong khoảng ngày này':'')+'.');
  write(rows,'Chi tiet hoa don','DanhSachChiTietHoaDon'+suffix(name,from,to),[12,18,12,26,14,12,14,14,20,12,14,28,8,18,16,10,12,14]);
  return rows.length-1;
}
export function exportReturns(state,{name='',from='',to=''}={}){
  const rows=returnRows(state,{from,to});if(rows.length<2)throw Error('Không có phiếu trả hàng nào'+(from||to?' trong khoảng ngày này':'')+'.');
  write(rows,'Chi tiet tra hang','DanhSachChiTietTraHang'+suffix(name,from,to),[12,18,12,26,12,20,14,14,12,20,10,14,28,8,18,16,10,12,14]);
  return rows.length-1;
}

const KINDS={
  sale:{title:'Xuất đơn bán hàng',run:exportSales,unit:'dòng hoá đơn bán'},
  return:{title:'Xuất đơn trả hàng',run:exportReturns,unit:'dòng trả hàng'},
  purchase:{title:'Xuất đơn nhập hàng',run:exportPurchases,unit:'dòng nhập hàng'},
};
// Hộp chọn khoảng ngày rồi xuất. c: {getState, now, toast, name, scope}.
export function openDocExport(kind,c){
  const k=KINDS[kind],m=modal(`${k.title} · ${c.name||''}`),today=c.now(),first=today.slice(0,8)+'01';
  m.body.innerHTML=`<form><p class="muted">Xuất Excel chi tiết từng dòng hàng của kho đang mở (cùng mẫu cột file KiotViet). Để trống cả hai ô ngày để xuất toàn bộ.</p>
    <div class="form-grid"><label>Từ ngày<input type="date" name="from" value="${esc(first)}"></label><label>Đến ngày<input type="date" name="to" value="${esc(today)}"></label></div>
    <p class="cloud-error" data-error role="alert"></p><div class="modal-actions"><button type="button" class="btn outline" data-close>Đóng</button><button class="btn primary" type="submit">Xuất Excel</button></div></form>`;
  const form=m.body.querySelector('form');m.body.querySelector('[data-close]').onclick=m.close;
  form.onsubmit=e=>{e.preventDefault();const {from,to}=Object.fromEntries(new FormData(form));
    try{if(from&&to&&from>to)throw Error('Từ ngày phải trước đến ngày.');const count=k.run(c.getState(),{name:c.scope||'',from,to});m.close();void count}
    catch(err){form.querySelector('[data-error]').textContent=err.message}};
}
