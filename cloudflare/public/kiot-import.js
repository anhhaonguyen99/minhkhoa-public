// Import of invoice-detail exports from the previous software (KiotViet).
// Columns are found by header name, so both export layouts work:
//  T2: Mã hóa đơn | Thời gian | … | Ghi chú | Tổng tiền hàng | Trạng thái | Nhóm hàng | Mã hàng | … | Ghi chú hàng hóa | Số lượng | Giá bán | Thành tiền
//  T1: Số hóa đơn | Ngày hóa đơn | … | Tổng tiền hàng | Tên kho | Mã hàng | … | Tổng số lượng bán | Đơn giá | Doanh số bán
// The invoices become read-only history (table mk_history): stock, debt and cash are not touched.
import {suggestCustomer,codeKey} from './legacy-sales.js';

const norm=v=>String(v??'').normalize('NFC').trim().replace(/\s+/g,' ').toLocaleLowerCase('vi');
export const fold=v=>norm(v).normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/g,'d');
const COLUMNS={
  invoice:['mã hóa đơn','mã hoá đơn','số hóa đơn','số hoá đơn'],
  date:['thời gian','ngày hóa đơn','ngày hoá đơn','ngày bán','ngày'],
  customerCode:['mã khách hàng','mã kh'],
  customerName:['tên khách hàng','khách hàng'],
  note:['ghi chú','ghi chú hóa đơn','ghi chú hoá đơn'],
  total:['tổng tiền hàng','tổng tiền'],
  status:['trạng thái'],
  group:['nhóm hàng'],
  store:['tên kho','kho'],
  code:['mã hàng'],
  name:['tên hàng'],
  unit:['đvt','đơn vị tính','đơn vị'],
  lineNote:['ghi chú hàng hóa','ghi chú hàng hoá','ghi chú dòng'],
  qty:['số lượng','tổng số lượng bán','số lượng bán'],
  price:['giá bán','đơn giá'],
  amount:['thành tiền','doanh số bán','doanh số'],
};
const REQUIRED={invoice:'Mã/Số hóa đơn',date:'Thời gian/Ngày hóa đơn',code:'Mã hàng',qty:'Số lượng',price:'Giá bán/Đơn giá'};
export const SPACE_LABEL={giay:'Kho giấy',nep:'Kho nẹp',khac:'Kho khác'};
export const PALLET_KEY='__PALLET__';

export const num=v=>{if(v===null||v===undefined||v==='')return 0;if(typeof v==='number')return v;const n=Number(String(v).replace(/\s/g,'').replace(/\.(?=\d{3}(\D|$))/g,'').replace(',','.'));return Number.isFinite(n)?n:0};
const pad=n=>String(n).padStart(2,'0');
// Excel times are local (Vietnam) times without a zone: keep the wall-clock value, mark it +07:00.
export function isoTime(v){
  if(v instanceof Date&&!Number.isNaN(v.getTime()))return `${v.getFullYear()}-${pad(v.getMonth()+1)}-${pad(v.getDate())}T${pad(v.getHours())}:${pad(v.getMinutes())}:${pad(v.getSeconds())}+07:00`;
  const s=String(v??'').trim(),vn=/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(s),iso=/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(s);
  const m=vn?[vn[3],vn[2],vn[1],vn[4],vn[5],vn[6]]:iso?[iso[1],iso[2],iso[3],iso[4],iso[5],iso[6]]:null;
  return m?`${m[0]}-${pad(m[1])}-${pad(m[2])}T${pad(m[3]||0)}:${pad(m[4]||0)}:${pad(m[5]||0)}+07:00`:'';
}
// "HD023163.02" -> {no:"HD023163", version:2}
export function splitInvoiceNo(raw){const s=String(raw??'').trim(),m=/^(.*?)\.(\d{1,3})$/.exec(s);return m?{no:m[1],version:Number(m[2])}:{no:s,version:0}}
// "SP000460{DEL}" -> code "SP000460", deleted in the old software
const cleanCode=raw=>{const s=String(raw??'').trim();return {code:s.replace(/\{DEL\}$/i,'').trim(),deleted:/\{DEL\}$/i.test(s)}};

export function parseInvoiceFile(aoa){
  const headerIndex=aoa.findIndex(r=>(r||[]).some(c=>COLUMNS.invoice.includes(norm(c))));
  if(headerIndex<0)throw Error('Không tìm thấy dòng tiêu đề có cột "Mã hóa đơn" hoặc "Số hóa đơn".');
  const header=aoa[headerIndex].map(norm),col={};
  for(const [key,names] of Object.entries(COLUMNS)){for(const name of names){const i=header.indexOf(name);if(i>=0){col[key]=i;break}}}
  const missing=Object.keys(REQUIRED).filter(k=>col[k]===undefined);
  if(missing.length)throw Error('File thiếu cột: '+missing.map(k=>REQUIRED[k]).join(', ')+'.');
  const byNo=new Map();let cancelled=0,badRows=0,zeroQty=0;const cancelledNos=new Set();
  aoa.slice(headerIndex+1).forEach(r=>{
    if(!r||r.every(c=>c===null||c===''))return;
    const get=k=>col[k]===undefined?null:r[col[k]];
    const rawNo=String(get('invoice')??'').trim();if(!rawNo){badRows++;return}
    const {no,version}=splitInvoiceNo(rawNo);
    if(/h[uủ]y/i.test(fold(get('status')))){if(!cancelledNos.has(rawNo)){cancelled++;cancelledNos.add(rawNo)}return}
    const soldAt=isoTime(get('date'));const {code,deleted}=cleanCode(get('code'));
    if(!soldAt||!code){badRows++;return}
    let inv=byNo.get(no);
    if(!inv||version>inv.version){inv={no,version,soldAt,customerCode:String(get('customerCode')??'').trim(),customerName:String(get('customerName')??'').trim()||'Khách lẻ',note:String(get('note')??'').trim(),fileTotal:num(get('total')),lines:[]};byNo.set(no,inv)}
    else if(version<inv.version)return; // an older edit of an invoice already read
    const qty=num(get('qty')),price=num(get('price')),amount=col.amount===undefined?qty*price:num(get('amount'));
    if(!(qty>0)){zeroQty++;return} // e.g. return-only rows of a sales ledger
    inv.lines.push({code,deleted,name:String(get('name')??code).trim(),group:String(get('group')??'').trim(),store:String(get('store')??'').trim(),unit:String(get('unit')??'').trim(),qty,price,amount,note:String(get('lineNote')??'').trim()});
  });
  for(const [no,i] of byNo)if(!i.lines.length)byNo.delete(no);
  const invoices=[...byNo.values()].sort((a,b)=>a.soldAt.localeCompare(b.soldAt)||a.no.localeCompare(b.no));
  for(const i of invoices)i.total=i.lines.reduce((n,l)=>n+l.amount,0);
  if(!invoices.length)throw Error('File không có hoá đơn hợp lệ.');
  const hasGroup=col.group!==undefined,hasStore=col.store!==undefined;
  return {invoices,cancelled,badRows,zeroQty,columns:Object.keys(col),classBy:hasGroup?'Nhóm hàng':hasStore?'Tên kho':'',hasNotes:col.note!==undefined||col.lineNote!==undefined};
}

// Which warehouse a line belongs to. The label is the product group, else the store name.
export const lineLabel=l=>isPalletCode(l.code)?PALLET_KEY:(l.group||l.store||'(không ghi)');
export const isPalletCode=code=>codeKey(code)==='PALLET';
export function defaultSpace(label){
  if(label===PALLET_KEY)return 'giay';
  const f=fold(label);
  if(/\bgiay\b/.test(f))return 'giay';
  if(/\bnep\b/.test(f))return 'nep';
  return 'khac';
}
export function labelSummary(invoices){
  const m=new Map();for(const i of invoices)for(const l of i.lines){const k=lineLabel(l);const s=m.get(k)||{label:k,lines:0,amount:0};s.lines++;s.amount+=l.amount;m.set(k,s)}
  return [...m.values()].sort((a,b)=>b.lines-a.lines);
}

// Split every invoice by warehouse; an invoice with paper and wood lines becomes two parts.
export function routeInvoices(invoices,mapping){
  const parts={};
  for(const i of invoices){
    const groups=new Map();
    for(const l of i.lines){const s=mapping.get(lineLabel(l))||defaultSpace(lineLabel(l));if(!groups.has(s))groups.set(s,[]);groups.get(s).push(l)}
    for(const [space,lines] of groups){(parts[space]??=[]).push({...i,lines,total:lines.reduce((n,l)=>n+l.amount,0),invoiceTotal:i.total,split:groups.size>1})}
  }
  return parts;
}

// A product matches its own code or a code merged into it earlier.
export const findProduct=(state,key)=>(state.products||[]).find(x=>codeKey(x.code)===key)||(state.products||[]).find(x=>(x.aliases||[]).some(a=>codeKey(a)===key));
const customerKey=i=>i.customerCode||'name:'+fold(i.customerName);
// For one warehouse: which customers/products already exist, which would be created.
export function planSpace(state,invoices){
  const customers=new Map(),products=new Map();
  for(const i of invoices){
    const k=customerKey(i);const c=customers.get(k)||{key:k,code:i.customerCode,name:i.customerName,invoices:0,amount:0};c.invoices++;c.amount+=i.total;customers.set(k,c);
    for(const l of i.lines){const pk=codeKey(l.code);const p=products.get(pk)||{key:pk,code:l.code,name:l.name,group:l.group||l.store,unit:l.unit,deleted:l.deleted,lines:0,qty:0};p.lines++;p.qty+=l.qty;products.set(pk,p)}
  }
  const known=state.customers||[];
  for(const c of customers.values()){
    const byCode=c.code&&known.find(x=>(x.legacyCodes||[]).includes(c.code));
    c.existingId=byCode?.id||suggestCustomer(known,{code:c.code||c.key,name:c.name})||'';
  }
  for(const p of products.values())p.existingId=findProduct(state,p.key)?.id||'';
  const sort=(a,b)=>a.name.localeCompare(b.name,'vi');
  return {invoices,customers:[...customers.values()].sort(sort),products:[...products.values()].sort((a,b)=>a.code.localeCompare(b.code,'vi'))};
}

// Apply the approved plan to a warehouse snapshot. decisions.customers: key -> existing id | '' (create)
// decisions.products: key -> true (create) | false (keep only in history). Returns id maps.
export function applySpace(state,plan,decisions,{makeId,nextCustomerCode,space,invoiceStart}){
  state.customers??=[];state.products??=[];state.lastPrices??=[];
  const customerIds=new Map(),productIds=new Map();let createdCustomers=0,createdProducts=0;
  for(const c of plan.customers){
    let target=state.customers.find(x=>x.id===(decisions.customers.get(c.key)??c.existingId));
    if(!target){target={id:makeId('c'),code:nextCustomerCode(state.customers),name:c.name,phone:'',address:'',openingDebt:0,historicalSales:0,historicalNetSales:0,lastTransactionDate:''};state.customers.push(target);createdCustomers++}
    if(c.code)target.legacyCodes=[...new Set([...(target.legacyCodes||[]),c.code])];
    customerIds.set(c.key,target.id);
  }
  for(const p of plan.products){
    let id=p.existingId||findProduct(state,p.key)?.id;
    if(!id&&decisions.products.get(p.key)!==false){
      const pallet=isPalletCode(p.code);
      id=makeId('p');state.products.push({id,type:'Hàng hóa',group:pallet?'Khác':(p.group||(space==='nep'?'Nẹp':space==='giay'?'Giấy':'Khác')),code:p.code,name:p.name||p.code,unit:p.unit||(pallet?'CÁI':space==='giay'?'TỜ':'CÁI'),purchasePrice:0,openingStock:0,reorder:0,defaultPrice:0,...(pallet?{trackStock:false}:{}),...(p.deleted?{discontinued:true}:{})});
      createdProducts++;
    }
    if(id)productIds.set(p.key,id);
  }
  // Latest non-zero price per customer + product feeds "Nhập giá cũ".
  const index=new Map(state.lastPrices.map(x=>[x.id,x]));let prices=0;
  for(const i of plan.invoices){const customerId=customerIds.get(customerKey(i));for(const l of i.lines){const productId=productIds.get(codeKey(l.code));if(!customerId||!productId||!(l.price>0))continue;const key=customerId+'|'+productId,date=i.soldAt.slice(0,10),old=index.get(key);if(old&&(old.date>date||(old.date===date&&String(old.invoice)>i.no)))continue;const entry={id:key,customerId,productId,date,invoice:i.no,unitPrice:l.price,qty:l.qty};if(old)Object.assign(old,entry);else{state.lastPrices.push(entry);index.set(key,entry)}prices++}}
  if(invoiceStart){const cur=state.invoiceNumbering;if(!cur||cur.prefix!==invoiceStart.prefix||invoiceStart.next>Number(cur.next||0))state.invoiceNumbering={...invoiceStart}}
  return {customerIds,productIds,createdCustomers,createdProducts,prices};
}

export function historyRows(plan,ids){
  return plan.invoices.map(i=>({invoice_no:i.no,version:i.version,sold_at:i.soldAt,customer_code:i.customerCode,customer_name:i.customerName,customer_id:ids.customerIds.get(customerKey(i))||'',note:i.note,total:i.total,invoice_total:i.invoiceTotal??i.total,split:!!i.split,
    lines:i.lines.map(l=>({productId:ids.productIds.get(codeKey(l.code))||'',code:l.code,name:l.name,group:l.group||l.store,unit:l.unit,qty:l.qty,price:l.price,amount:l.amount,note:l.note}))}));
}
// DB row -> the invoice shape used by the history views
export const rowToInvoice=r=>({no:r.invoice_no,version:r.version,soldAt:r.sold_at,customerCode:r.customer_code,customerName:r.customer_name,customerId:r.customer_id,note:r.note,total:Number(r.total),invoiceTotal:Number(r.invoice_total),split:r.split,lines:r.lines||[]});

// Next number after the largest "HD" + digits in the file (offline numbers like HDO… are ignored).
// Files with plain numeric invoice numbers (e.g. 120526) continue that sequence instead.
export function invoiceStartFrom(invoices){
  let max=0,width=6,plain=0,plainWidth=0;
  for(const i of invoices){const m=/^HD(\d+)$/.exec(i.no);if(m){max=Math.max(max,Number(m[1]));width=Math.max(width,m[1].length)}else if(/^\d+$/.test(i.no)){plain=Math.max(plain,Number(i.no));plainWidth=Math.max(plainWidth,i.no.length)}}
  return max?{prefix:'HD',width,next:max+1}:plain?{prefix:'',width:plainWidth,next:plain+1}:null;
}
export const formatInvoiceNo=s=>s?(s.prefix||'')+String(s.next).padStart(s.prefix?s.width:0,'0'):'';

// One key per real customer across warehouses: old code first, else app id, else name.
export const historyCustomerKey=i=>i.customerCode?'code:'+i.customerCode:(i.customerId||'name:'+fold(i.customerName));
// Totals per customer / product for the result screen and the history browser.
export function summarize(invoices){
  const customers=new Map(),products=new Map();
  for(const i of invoices){
    const ck=historyCustomerKey(i);const c=customers.get(ck)||{key:ck,code:i.customerCode,name:i.customerName,customerId:i.customerId,invoices:0,amount:0,last:''};c.invoices++;c.amount+=Number(i.total);if(i.soldAt>c.last)c.last=i.soldAt;customers.set(ck,c);
    for(const l of i.lines){const pk=l.productId||codeKey(l.code);const p=products.get(pk)||{key:pk,code:l.code,name:l.name,group:l.group,unit:l.unit,productId:l.productId,qty:0,amount:0,invoices:new Set(),last:'',lastPrice:0};p.qty+=Number(l.qty);p.amount+=Number(l.amount);p.invoices.add(i.no);if(i.soldAt>=p.last&&l.price>0){p.last=i.soldAt;p.lastPrice=l.price}products.set(pk,p)}
  }
  return {customers:[...customers.values()].sort((a,b)=>b.amount-a.amount),products:[...products.values()].map(p=>({...p,invoices:p.invoices.size})).sort((a,b)=>b.amount-a.amount)};
}

// "Ghi sổ": turn imported invoices dated on/after `from` into real sales (stock out with
// no pallet → oldest pallet first, may go negative; full amount owed, payments entered later).
// Keeps the old number incl. ".NN"; an invoice whose number already exists is skipped.
export function postInvoices(state,invoices,ids,{from,batchId,makeId,source}){
  state.orders??=[];state.ledger??=[];
  const baseOf=no=>String(no).replace(/\.\d+$/,''),existing=new Set(state.orders.map(o=>baseOf(o.orderNo)));
  const debt=new Map();const owed=id=>{if(!debt.has(id))debt.set(id,Number(state.customers.find(c=>c.id===id)?.openingDebt||0)+state.ledger.filter(e=>e.customerId===id).reduce((n,e)=>n+Number(e.amount||0),0));return debt.get(id)};
  const result={posted:0,existed:0,missingProduct:0,amount:0};
  for(const i of invoices.slice().sort((a,b)=>a.soldAt.localeCompare(b.soldAt))){
    const date=i.soldAt.slice(0,10);if(!from||date<from)continue;
    if(existing.has(i.no)){result.existed++;continue}
    const customerId=ids.customerIds.get(customerKey(i));
    const lines=i.lines.map(l=>{const productId=ids.productIds.get(codeKey(l.code)),product=state.products.find(p=>p.id===productId);return product&&{id:makeId('line'),productId,palletCode:product.trackStock===false?'PALLET':'',qty:Number(l.qty),unitPrice:Math.round(Number(l.price)||0),...(l.name&&l.name!==product.name?{label:l.name}:{}),...(l.note?{note:l.note}:{})}});
    if(!customerId||lines.some(l=>!l)){result.missingProduct++;continue}
    const subtotal=lines.reduce((n,l)=>n+Math.round(l.qty*l.unitPrice),0),orderNo=i.version?`${i.no}.${String(i.version).padStart(2,'0')}`:i.no,id=makeId('order');
    state.orders.push({id,orderNo,date,customerId,lines,note:i.note||'',subtotal,discount:0,total:subtotal,paid:0,remaining:subtotal,previousDebt:owed(customerId),accountId:'',status:'confirmed',importBatch:batchId,importSource:source,soldAt:i.soldAt});
    state.ledger.push({id:makeId('ledger'),customerId,orderId:id,orderNo,date,amount:subtotal,type:'sale_debt',description:`Ghi nợ ${orderNo} (phần mềm cũ)`});
    debt.set(customerId,owed(customerId)+subtotal);existing.add(i.no);result.posted++;result.amount+=subtotal;
  }
  return result;
}
// Undo the posted part of one import, except invoices edited or returned since.
export function undoPosted(state,batchId){
  const returned=new Set((state.inventoryDocs||[]).map(d=>d.returnOrderId).filter(Boolean));
  const remove=new Set((state.orders||[]).filter(o=>o.importBatch===batchId&&!(o.revisions||[]).length&&!returned.has(o.id)).map(o=>o.id));
  const kept=(state.orders||[]).filter(o=>o.importBatch===batchId&&!remove.has(o.id)).map(o=>o.orderNo);
  state.orders=(state.orders||[]).filter(o=>!remove.has(o.id));
  state.ledger=(state.ledger||[]).filter(e=>!remove.has(e.orderId));
  return {removed:remove.size,kept};
}
