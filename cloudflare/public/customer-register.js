const normalizeName=value=>String(value??'').trim().replace(/\s+/g,' ').toLocaleLowerCase('vi');
const normalizeHeader=value=>String(value??'').trim().replace(/\s+/g,' ').toLocaleLowerCase('vi');
const columns={
  name:'tên khách hàng',phone:'điện thoại',address:'địa chỉ',lastDate:'ngày giao dịch cuối',
  debt:'nợ cần thu hiện tại',sales:'tổng bán',netSales:'tổng bán trừ trả hàng'
};
function parseMoney(value,row,label){
  if(value===null||value===undefined||value==='')return 0;
  const cleaned=typeof value==='number'?value:Number(String(value).replace(/\s/g,'').replace(/\./g,'').replace(',','.'));
  if(!Number.isSafeInteger(cleaned))throw Error(`Dòng ${row}: ${label} không phải số nguyên đồng hợp lệ.`);
  return cleaned;
}
function parseDate(value,row){
  if(value===null||value===undefined||value==='')return '';
  if(value instanceof Date){if(Number.isNaN(value.getTime()))throw Error(`Dòng ${row}: ngày giao dịch không hợp lệ.`);return value.toISOString().slice(0,10)}
  const s=String(value).trim(),iso=/^(\d{4})-(\d{2})-(\d{2})/.exec(s),vn=/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  const result=iso?`${iso[1]}-${iso[2]}-${iso[3]}`:vn?`${vn[3]}-${vn[2].padStart(2,'0')}-${vn[1].padStart(2,'0')}`:'';
  if(!result||Number.isNaN(new Date(`${result}T00:00:00Z`).getTime())||new Date(`${result}T00:00:00Z`).toISOString().slice(0,10)!==result)throw Error(`Dòng ${row}: ngày giao dịch không hợp lệ.`);
  return result;
}
export function nextCustomerCode(customers){
  const used=new Set(customers.map(c=>String(c.code||'').toUpperCase()));
  let number=Math.max(0,...[...used].map(code=>/^KH\d+$/.test(code)?Number(code.slice(2)):0))+1;
  let code=`KH${String(number).padStart(3,'0')}`;
  while(used.has(code)){number++;code=`KH${String(number).padStart(3,'0')}`}
  return code;
}
export function parseCustomerRows(rows){
  if(!rows.length)throw Error('File Excel chưa có dữ liệu khách hàng.');
  const keys=new Map(Object.keys(rows[0]).map(key=>[normalizeHeader(key),key]));
  const missing=Object.values(columns).filter(label=>!keys.has(label));
  if(missing.length)throw Error(`File thiếu cột: ${missing.join(', ')}.`);
  const value=(row,key)=>row[keys.get(columns[key])];
  const seen=new Set(),records=[];
  for(const [index,row] of rows.entries()){
    const name=String(value(row,'name')??'').trim().replace(/\s+/g,' ');
    if(!name)continue;
    const identity=normalizeName(name);
    if(seen.has(identity))throw Error(`Dòng ${index+2}: trùng tên khách hàng trong file (${name}).`);
    seen.add(identity);
    const phone=String(value(row,'phone')??'').trim(),address=String(value(row,'address')??'').trim();
    records.push({name,phone,address,lastTransactionDate:parseDate(value(row,'lastDate'),index+2),importDebt:parseMoney(value(row,'debt'),index+2,'Nợ cần thu hiện tại'),historicalSales:parseMoney(value(row,'sales'),index+2,'Tổng bán'),historicalNetSales:parseMoney(value(row,'netSales'),index+2,'Tổng bán trừ trả hàng')});
  }
  if(!records.length)throw Error('File không có tên khách hàng hợp lệ.');
  return records;
}
export function customerImportPlan(customers,records){
  const existing=new Set(customers.map(c=>normalizeName(c.name)));
  return {newRecords:records.filter(r=>!existing.has(normalizeName(r.name))),skipped:records.filter(r=>existing.has(normalizeName(r.name))).length};
}
export function createImportedCustomers(customers,records,{includeDebt=false,makeId}){
  const {newRecords,skipped}=customerImportPlan(customers,records),known=[...customers],added=[];
  for(const row of newRecords){
    const customer={id:makeId('c'),code:nextCustomerCode(known),name:row.name,phone:row.phone,address:row.address,openingDebt:includeDebt?row.importDebt:0,lastTransactionDate:row.lastTransactionDate,historicalSales:row.historicalSales,historicalNetSales:row.historicalNetSales};
    known.push(customer);added.push(customer);
  }
  return {added,skipped};
}
export async function commitCustomerImport(records,{includeDebt,fetchSnapshot,saveSnapshot,makeId,maxAttempts=3}){
  for(let attempt=0;attempt<maxAttempts;attempt++){
    const snapshot=await fetchSnapshot();
    if(!snapshot||!Array.isArray(snapshot.data?.customers)||!Number.isSafeInteger(Number(snapshot.revision)))throw Error('Không đọc được danh sách khách hàng mới nhất từ cloud.');
    const result=createImportedCustomers(snapshot.data.customers,records,{includeDebt,makeId});
    if(!result.added.length)return {...result,state:snapshot.data,revision:Number(snapshot.revision)};
    const next=structuredClone(snapshot.data);
    next.customers.push(...result.added);
    try{
      const revision=await saveSnapshot(next,Number(snapshot.revision));
      return {...result,state:next,revision:Number(revision)};
    }catch(error){
      if(error?.code==='40001'&&attempt<maxAttempts-1)continue;
      throw error;
    }
  }
}
// Per-customer totals from one pass over the documents, reused while the lists are unchanged
// (same arrays, same lengths). Tens of thousands of invoices × every customer was too slow.
const metricsCache=new WeakMap();
function customerIndex(state){
  const lists=[state.orders||[],state.cashVouchers||[],state.ledger||[],state.inventoryDocs||[]],hit=metricsCache.get(state);
  if(hit&&hit.lists.every((l,i)=>l===lists[i]&&hit.lengths[i]===l.length))return hit.index;
  const index=new Map(),of=id=>{let x=index.get(id);if(!x){x={sales:0,last:'',ledger:0,returns:0};index.set(id,x)}return x};
  for(const o of lists[0]){if(o.status==='cancelled')continue;const x=of(o.customerId);x.sales+=Number(o.total||0);if((o.date||'')>x.last)x.last=o.date}
  for(const v of lists[1]){if(!v.customerId||v.status==='cancelled')continue;const x=of(v.customerId);if((v.date||'')>x.last)x.last=v.date}
  for(const e of lists[2]){of(e.customerId).ledger+=Number(e.amount||0)}
  for(const d of lists[3]){if((d.returnOrderId||d.returnSource)&&d.customerId&&d.status!=='cancelled')of(d.customerId).returns+=Number(d.creditAmount||0)}
  metricsCache.set(state,{lists,lengths:lists.map(l=>l.length),index});
  return index;
}
// Debt of every customer over [from, to]: opening (before from), increase, decrease, closing.
const periodCache=new WeakMap();
export function customerPeriodDebt(state,from,to){
  const ledger=state.ledger||[],key=from+'|'+to,hit=periodCache.get(state);
  if(hit&&hit.key===key&&hit.ledger===ledger&&hit.n===ledger.length&&hit.customers===state.customers)return hit.map;
  const map=new Map();for(const c of state.customers||[])map.set(c.id,{opening:Number(c.openingDebt||0),increase:0,decrease:0,closing:0,count:0});
  for(const e of ledger){const x=map.get(e.customerId);if(!x)continue;const a=Number(e.amount||0),d=e.date||'';if(d<from)x.opening+=a;else if(d<=to){x.count++;if(a>0)x.increase+=a;else x.decrease-=a}}
  for(const x of map.values())x.closing=x.opening+x.increase-x.decrease;
  periodCache.set(state,{key,ledger,n:ledger.length,customers:state.customers,map});return map;
}
export function customerMetrics(state,customer){
  const x=customerIndex(state).get(customer.id)||{sales:0,last:'',ledger:0,returns:0};
  const lastDate=[customer.lastTransactionDate||'',x.last||''].sort().at(-1)||'';
  return {lastDate,currentDebt:Number(customer.openingDebt||0)+x.ledger,totalSales:Number(customer.historicalSales||0)+x.sales,netSales:Number(customer.historicalNetSales||0)+x.sales-x.returns};
}
export function openingDebtImpact(state,customer,newOpeningDebt){
  if(String(newOpeningDebt).trim()==='')throw Error('Nợ đầu kỳ không được bỏ trống.');
  const opening=Number(newOpeningDebt);
  if(!Number.isSafeInteger(opening))throw Error('Nợ đầu kỳ phải là số nguyên đồng hợp lệ.');
  const before=customerMetrics(state,customer).currentDebt;
  const difference=opening-Number(customer.openingDebt||0),after=before+difference;
  if(!Number.isSafeInteger(after))throw Error('Nợ hiện tại vượt giới hạn số tiền hợp lệ.');
  return {before,after,difference};
}
