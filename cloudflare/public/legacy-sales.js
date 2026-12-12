// Import of the old accounting software's "Sổ chi tiết bán hàng" export.
// Only two facts are kept: the last invoice number (so new invoices continue the
// sequence) and the latest unit price per customer + product. Stock, debt and
// cash are NOT touched: these sales were already recorded in the old system.

export const SPACE_STORES={
  khac:['giấy nhà máy tiến xuân','kho cốt','kho giấy nhà máy','kho bỏ'],
  giay:['kho giấy'],
  nep:['kho nẹp'],
};
const COLUMNS={
  date:['ngày hóa đơn','ngày hoá đơn'],invoice:['số hóa đơn','số hoá đơn'],
  customerCode:['mã khách hàng'],customerName:['tên khách hàng'],
  productCode:['mã hàng'],productName:['tên hàng'],unit:['đvt'],
  qty:['tổng số lượng bán','số lượng bán','số lượng'],price:['đơn giá'],amount:['doanh số bán','thành tiền'],store:['tên kho','kho'],
};
const REQUIRED=['date','invoice','customerName','productCode','qty','store'];
const LABEL={date:'Ngày hóa đơn',invoice:'Số hóa đơn',customerName:'Tên khách hàng',productCode:'Mã hàng',qty:'Tổng số lượng bán',store:'Tên kho'};

export const norm=v=>String(v??'').normalize('NFC').trim().replace(/\s+/g,' ').toLocaleLowerCase('vi');
export const codeKey=v=>String(v??'').normalize('NFC').replace(/\s+/g,'').toUpperCase();
// "GIẤY. DDM ( THÁI HƯNG THỊNH)" -> "ddm"; "NẸP- GIAY.TÍNH HỢP" -> "tính hợp"
// Accent-insensitive: the old software often stores names without Vietnamese marks.
const fold=v=>norm(v).normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/g,'d');
export function bareName(v){
  let s=fold(v).replace(/\(.*?\)/g,' ');
  for(let i=0;i<3;i++)s=s.replace(/^(giay|nep|van|gc)\s*[.\-:]?\s*/,'');
  return s.replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}
function cellDate(v){
  if(v instanceof Date&&!Number.isNaN(v.getTime())){const d=new Date(v.getTime()+12*36e5);return d.toISOString().slice(0,10)}
  const s=String(v??'').trim(),vn=/^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s),iso=/^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return vn?`${vn[3]}-${vn[2].padStart(2,'0')}-${vn[1].padStart(2,'0')}`:iso?iso[0]:'';
}
function cellNumber(v){
  if(v===null||v===undefined||v==='')return null;
  if(typeof v==='number')return v;
  const n=Number(String(v).replace(/\s/g,'').replace(/\./g,'').replace(',','.'));
  return Number.isFinite(n)?n:null;
}

// rows: array of arrays (XLSX header:1). The header row is searched, so title rows above it are fine.
export function parseLegacySales(rows){
  const headerIndex=rows.findIndex(r=>(r||[]).some(c=>COLUMNS.invoice.includes(norm(c))));
  if(headerIndex<0)throw Error('Không tìm thấy dòng tiêu đề có cột "Số hóa đơn".');
  const header=rows[headerIndex].map(norm),col={};
  for(const [key,names] of Object.entries(COLUMNS)){const i=header.findIndex(h=>names.includes(h));if(i>=0)col[key]=i}
  const missing=REQUIRED.filter(k=>col[k]===undefined);
  if(missing.length)throw Error('File thiếu cột: '+missing.map(k=>LABEL[k]).join(', ')+'.');
  if(col.price===undefined&&col.amount===undefined)throw Error('File cần cột "Đơn giá" hoặc "Doanh số bán".');
  const records=[];let maxInvoice=0;
  rows.slice(headerIndex+1).forEach((r,offset)=>{
    const get=k=>col[k]===undefined?null:r?.[col[k]];
    const invoice=String(get('invoice')??'').trim(),date=cellDate(get('date')),productCode=String(get('productCode')??'').trim(),customerName=String(get('customerName')??'').trim();
    if(/^\d+$/.test(invoice))maxInvoice=Math.max(maxInvoice,Number(invoice));
    if(!invoice||!date||!productCode||!customerName)return;
    const qty=cellNumber(get('qty')),amount=cellNumber(get('amount'));
    let price=cellNumber(get('price'));
    if((price===null||price===0)&&amount&&qty>0)price=Math.round(amount/qty);
    records.push({row:headerIndex+offset+2,date,invoice,customerCode:String(get('customerCode')??'').trim(),customerName,productCode,productName:String(get('productName')??productCode).trim(),unit:String(get('unit')??'').trim(),qty:qty??0,price,store:String(get('store')??'').trim()});
  });
  if(!records.length)throw Error('File không có dòng hóa đơn hợp lệ.');
  return {records,maxInvoice};
}

export function storeSummary(records,spaceId){
  const defaults=new Set(SPACE_STORES[spaceId]||[]),map=new Map();
  for(const r of records){const k=norm(r.store);const s=map.get(k)||{key:k,label:r.store||'(Không ghi kho)',rows:0,priced:0,selected:defaults.has(k)};s.rows++;if(r.qty>0&&r.price>0)s.priced++;map.set(k,s)}
  return [...map.values()].sort((a,b)=>b.selected-a.selected||b.rows-a.rows);
}

// Suggest an existing customer for a legacy customer: remembered code, exact name, then bare name.
export function suggestCustomer(customers,legacy){
  const byCode=customers.find(c=>(c.legacyCodes||[]).includes(legacy.code));if(byCode)return byCode.id;
  // Most specific first: same full name, then an app name equal to the name without
  // its "GIẤY./NẸP-" prefix, and only then compare both names without prefixes.
  const plain=v=>fold(v).replace(/[^\p{L}\p{N}]+/gu,' ').trim(),full=plain(legacy.name),bare=bareName(legacy.name);
  return (customers.find(c=>plain(c.name)===full)||(bare&&(customers.find(c=>plain(c.name)===bare)||customers.find(c=>bareName(c.name)===bare))))?.id||'';
}

// Legacy customers / products appearing in the selected stores' priced rows.
export function importPlan(state,records,selectedStores){
  const keep=records.filter(r=>selectedStores.has(norm(r.store))&&r.qty>0&&r.price>0);
  const customers=new Map(),products=new Map();
  for(const r of keep){
    const ck=r.customerCode||norm(r.customerName);
    if(!customers.has(ck))customers.set(ck,{code:ck,name:r.customerName,rows:0});customers.get(ck).rows++;
    const pk=codeKey(r.productCode);
    if(!products.has(pk)){const existing=state.products.find(p=>codeKey(p.code)===pk);products.set(pk,{key:pk,code:r.productCode,name:r.productName,unit:r.unit,productId:existing?.id||''})}
  }
  for(const c of customers.values())c.suggestion=suggestCustomer(state.customers,c);
  return {rows:keep,customers:[...customers.values()].sort((a,b)=>a.name.localeCompare(b.name,'vi')),products:[...products.values()]};
}

// customerChoice: legacyCode -> existing customer id, or '' to create a new customer.
export function applyLegacyImport(state,plan,{customerChoice,nextInvoice,makeId,nextCustomerCode,group}){
  const customerIds=new Map();
  for(const legacy of plan.customers){
    let id=customerChoice.get(legacy.code)||'';let customer=state.customers.find(c=>c.id===id);
    if(!customer){customer={id:makeId('c'),code:nextCustomerCode(state.customers),name:legacy.name,phone:'',address:'',openingDebt:0,historicalSales:0,historicalNetSales:0,lastTransactionDate:''};state.customers.push(customer)}
    customer.legacyCodes=[...new Set([...(customer.legacyCodes||[]),legacy.code])];
    customerIds.set(legacy.code,customer.id);
  }
  const productIds=new Map();let createdProducts=0;
  for(const p of plan.products){
    let id=p.productId||state.products.find(x=>codeKey(x.code)===p.key)?.id;
    if(!id){id=makeId('p');state.products.push({id,type:'Hàng hóa',group,code:p.code,name:p.name||p.code,unit:p.unit||'TỜ',purchasePrice:0,openingStock:0,reorder:0,defaultPrice:0});createdProducts++}
    productIds.set(p.key,id);
  }
  state.lastPrices??=[];
  const index=new Map(state.lastPrices.map(x=>[x.id,x]));let updated=0;
  const newer=(a,b)=>!b||a.date>b.date||(a.date===b.date&&Number(a.invoice)>=Number(b.invoice));
  for(const r of plan.rows){
    const customerId=customerIds.get(r.customerCode||norm(r.customerName)),productId=productIds.get(codeKey(r.productCode)),id=customerId+'|'+productId;
    const entry={id,customerId,productId,date:r.date,invoice:r.invoice,unitPrice:r.price,qty:r.qty};
    const old=index.get(id);if(!newer(entry,old))continue;
    if(old)Object.assign(old,entry);else{state.lastPrices.push(entry);index.set(id,entry)}updated++;
  }
  const n=Number(nextInvoice);
  if(Number.isSafeInteger(n)&&n>0)state.invoiceNumbering={next:n};
  return {customersCreated:plan.customers.filter(c=>!customerChoice.get(c.code)).length,productsCreated:createdProducts,pricesUpdated:updated};
}

// New sale number. With a prefix (imported "HD" + 6 digits) continue after the largest
// HD number in use, ignoring revision suffixes (.01). Without one: plain numbers, else BH00001.
// New sales get the warehouse prefix: Kho giấy HDG000001, Kho nẹp HDN…, Kho khác HDK…
// (imported KiotViet invoices keep their HD numbers).
export const SALE_PREFIX={giay:'HDG',nep:'HDN',khac:'HDK'};
export function nextOrderNo(state,space=''){
  const orders=state.orders||[],cfg=state.invoiceNumbering||{},start=Number(cfg.next||0),own=SALE_PREFIX[space];
  if(own){const re=new RegExp('^'+own+'(\\d+)(?:\\.\\d+)?$');return own+String(Math.max(Number(state.periodClose?.floors?.[own]||0),...orders.map(o=>Number(re.exec(String(o.orderNo))?.[1]||0)))+1).padStart(6,'0')}
  if(cfg.prefix){
    const re=new RegExp('^'+cfg.prefix+'(\\d+)(?:\\.\\d+)?$'),width=Number(cfg.width||6);
    const used=Math.max(0,...orders.map(o=>Number(re.exec(String(o.orderNo))?.[1]||0)));
    return cfg.prefix+String(Math.max(start,used+1)).padStart(width,'0');
  }
  if(start>0){
    const used=Math.max(0,...orders.map(o=>/^\d+$/.test(String(o.orderNo))?Number(o.orderNo):0));
    return String(Math.max(start,used+1));
  }
  return `BH${String(Number(state.periodClose?.floors?.BH||0)+orders.length+1).padStart(5,'0')}`;
}
