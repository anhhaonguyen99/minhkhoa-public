// Sổ chung (bảng nền) cho công nợ: mọi phiếu thu tiền khách, điều chỉnh, chiết khấu, bù trừ và
// phiếu công nợ nhà cung cấp được ghi vào một sổ duy nhất là "Sổ quỹ" (kho soquy), không chia
// kho. Hoá đơn, trả hàng và hàng hoá vẫn ở từng kho. Công nợ của một khách / NCC = tổng của
// mọi kho cộng sổ chung; các kho chỉ để xem chi tiết.
import {initializeCashbook,nextVoucherNo} from './cashbook.js';
import {upsertShared,gidOf} from './customer-sync.js';
import {customerMetrics} from './customer-register.js';
import {supplierBalance} from './supplier-debt.js';

export const COMMON='soquy';

// The common book; a login without access to it writes to the open warehouse instead.
export const commonSpaceId=(spaces,c)=>spaces.some(s=>s.id===COMMON)?COMMON:c.scope;
export const commonSpaceName=(spaces,c)=>spaces.find(s=>s.id===commonSpaceId(spaces,c))?.name||'Sổ quỹ';

// Cash funds of the common book (the default fund is created on the first voucher).
export function commonAccounts(spaces,c){
  const d=spaces.find(s=>s.id===commonSpaceId(spaces,c))?.data||{};
  return (d.cashAccounts?.length?d.cashAccounts:[{id:'cash-main',name:'Quỹ tiền mặt'}]).filter(a=>!a.closed);
}

// Get ready to write in the common book: default fund, and the customer copied there if missing.
export function prepareCommon(next){
  initializeCashbook(next);
  if(!next.cashAccounts.length)next.cashAccounts.push({id:'cash-main',type:'cash',name:'Quỹ tiền mặt',bank:'',accountNumber:'',openingBalance:0,openingDate:'2000-01-01'});
  next.ledger??=[];next.customers??=[];return next;
}
export function ensureCustomer(next,key,spaces){
  let cu=next.customers.find(x=>gidOf(x)===key);if(cu)return cu;
  const src=spaces.map(s=>(s.data?.customers||[]).find(x=>gidOf(x)===key)).find(Boolean);
  if(!src)throw Error('Không tìm thấy khách hàng.');
  upsertShared(next,[{gid:key,code:src.code,name:src.name,phone:src.phone||'',address:src.address||'',legacyCodes:src.legacyCodes||[]}]);
  return next.customers.find(x=>gidOf(x)===key);
}

// Totals over every warehouse (and the common book).
export function totalCustomerDebt(spaces,key){
  return spaces.reduce((n,s)=>{const d=s.data||{},cu=(d.customers||[]).find(x=>gidOf(x)===key);return n+(cu?customerMetrics(d,cu).currentDebt:0)},0);
}
export function totalSupplierOwed(spaces,key){return spaces.reduce((n,s)=>n+supplierBalance(s.data||{},key),0)}

// One entry per shared customer (for pickers), with the total debt.
export function sharedCustomers(spaces){
  const map=new Map();
  for(const s of spaces)for(const cu of s.data?.customers||[]){const k=gidOf(cu);if(!map.has(k))map.set(k,{key:k,code:cu.code,name:cu.name})}
  return [...map.values()].map(x=>({...x,debt:totalCustomerDebt(spaces,x.key)}));
}

// ---- Chuyển phiếu công nợ đang nằm ở kho hàng về sổ chung -------------------------------
// Chuyển: phiếu thu tiền khách không gắn hoá đơn (PT), điều chỉnh (DC), chiết khấu (CK).
// Giữ nguyên ở kho: phiếu thu lập ngay trên hoá đơn bán (thuộc về hoá đơn), chứng từ đã khoá sổ.
// Tiền của phiếu thu chuyển sang quỹ tiền mặt của sổ chung; số chứng từ được đánh lại theo sổ
// chung, số cũ ghi trong diễn giải. Tổng nợ của khách không đổi.
export function movablesOf(sp){
  const s=sp.data||{},through=s.periodClose?.through||'',open=d=>!(through&&d.date<=through);
  const byId=new Map((s.customers||[]).map(c=>[c.id,c]));
  const items=[];
  for(const v of s.cashVouchers||[])if(v.kind==='receipt'&&v.reason==='customer'&&!v.saleOrderId&&v.status!=='cancelled'&&open(v)){
    const cu=byId.get(v.customerId);if(!cu)continue;
    items.push({kind:'voucher',from:sp.id,fromName:sp.name,doc:v,customer:cu,amount:Number(v.amount),entries:(s.cashEntries||[]).filter(e=>e.voucherId===v.id),ledger:(s.ledger||[]).filter(l=>l.orderId===v.id)});
  }
  for(const d of s.debtAdjustments||[])if(open(d)&&d.status!=='cancelled'){
    const cu=byId.get(d.customerId);if(!cu)continue;
    items.push({kind:'adjustment',from:sp.id,fromName:sp.name,doc:d,customer:cu,amount:Number(d.amount),entries:[],ledger:(s.ledger||[]).filter(l=>l.orderId===d.id)});
  }
  return items;
}
export function planMoveToCommon(spaces,c){
  const target=commonSpaceId(spaces,c);
  return {target,items:spaces.filter(s=>s.id!==target).flatMap(movablesOf)};
}
// Add the items to the common book (skips what is already there, so it can be run again).
export function putInCommon(next,items,spaces){
  prepareCommon(next);next.debtAdjustments??=[];
  const fund=next.cashAccounts.find(a=>a.type!=='bank'&&!a.closed)||next.cashAccounts[0];
  const have=new Set([...next.cashVouchers.map(v=>v.id),...next.debtAdjustments.map(d=>d.id)]);let added=0;
  for(const it of items){
    if(have.has(it.doc.id))continue;
    const cu=ensureCustomer(next,gidOf(it.customer),spaces),from=`chuyển từ ${it.fromName} ${it.doc.no||it.doc.docNo}`;
    if(it.kind==='voucher'){
      const no=nextVoucherNo(next,'receipt',{accountId:fund.id});
      next.cashVouchers.push({...structuredClone(it.doc),no,customerId:cu.id,accountId:fund.id,counterAccountId:'',note:[it.doc.note,from].filter(Boolean).join(' · '),movedFrom:{space:it.from,no:it.doc.no}});
      for(const e of it.entries)next.cashEntries.push({...structuredClone(e),accountId:fund.id});
      for(const l of it.ledger)next.ledger.push({...structuredClone(l),customerId:cu.id,orderNo:no});
    }else{
      const prefix=/^[A-Z]+/.exec(it.doc.docNo||'')?.[0]||'DC',n=Math.max(Number(next.periodClose?.floors?.[prefix]||0),...next.debtAdjustments.filter(d=>String(d.docNo).startsWith(prefix)).map(d=>Number(String(d.docNo).slice(prefix.length))||0))+1;
      const docNo=prefix+String(n).padStart(5,'0');
      next.debtAdjustments.push({...structuredClone(it.doc),docNo,customerId:cu.id,reason:[it.doc.reason,from].filter(Boolean).join(' · '),movedFrom:{space:it.from,no:it.doc.docNo}});
      for(const l of it.ledger)next.ledger.push({...structuredClone(l),customerId:cu.id,orderNo:docNo});
    }
    added++;
  }
  return added;
}
// Remove the moved items from their warehouse.
export function takeOutOf(next,items){
  const ids=new Set(items.map(it=>it.doc.id));
  const before=(next.cashVouchers||[]).length+(next.debtAdjustments||[]).length;
  next.cashVouchers=(next.cashVouchers||[]).filter(v=>!ids.has(v.id));
  next.cashEntries=(next.cashEntries||[]).filter(e=>!ids.has(e.voucherId));
  next.debtAdjustments=(next.debtAdjustments||[]).filter(d=>!ids.has(d.id));
  next.ledger=(next.ledger||[]).filter(l=>!ids.has(l.orderId));
  return before-(next.cashVouchers.length+next.debtAdjustments.length);
}
