// Import of KiotViet "Danh sách chi tiết trả hàng" (customer returns).
// One return (Mã trả hàng TH…) = a stock receipt "Khách trả hàng" in the warehouse of its
// goods + a debt decrease of "Cần trả khách". The file gives only the PALLET price per line
// (paper lines are 0): the line values used for display are estimated from the customer's
// latest price, the total credited is always the file's amount.
import {fold,findProduct,isPalletCode,isoTime,num,SPACE_LABEL} from './kiot-import.js';
import {suggestCustomer,codeKey} from './legacy-sales.js';
import {assignReceiptLots} from './commerce-actions.js';

export const RETURN_REASON='Khách trả hàng';
const COLUMNS={
  no:['Mã trả hàng','Mã phiếu trả','Số phiếu trả'],time:['Thời gian','Ngày trả','Thời gian trả'],
  customerCode:['Mã khách hàng','Mã KH'],customerName:['Tên khách hàng','Khách hàng'],note:['Ghi chú'],
  total:['Cần trả khách'],goods:['Tổng sau giảm giá','Tổng tiền hàng trả'],refunded:['Đã trả khách'],status:['Trạng thái'],
  code:['Mã hàng'],name:['Tên hàng'],unit:['ĐVT','Đơn vị tính'],lineNote:['Ghi chú hàng hóa','Ghi chú hàng hoá'],
  qty:['Số lượng'],price:['Giá bán','Đơn giá'],discount:['Giảm giá']
};
const SPACES=['giay','nep','khac'];

export function parseReturnFile(aoa){
  const head=(aoa[0]||[]).map(h=>fold(h)),col={};
  for(const [k,names] of Object.entries(COLUMNS))col[k]=head.findIndex(h=>names.some(n=>fold(n)===h));
  const missing=['no','time','code','qty'].filter(k=>col[k]<0);
  if(missing.length)throw Error('File không đúng mẫu danh sách chi tiết trả hàng (thiếu cột: '+missing.map(k=>COLUMNS[k][0]).join(', ')+').');
  const get=(r,k)=>col[k]>=0?r[col[k]]:null,docs=new Map();let cancelled=0,badRows=0;
  for(const r of aoa.slice(1)){
    const no=String(get(r,'no')??'').trim();if(!no)continue;
    if(/hủy|huỷ/i.test(String(get(r,'status')??''))){cancelled++;continue}
    const soldAt=isoTime(get(r,'time')),code=String(get(r,'code')??'').trim(),qty=num(get(r,'qty'));
    if(!soldAt||!code||!(qty>0)){badRows++;continue}
    let d=docs.get(no);
    if(!d){const total=col.total>=0?num(get(r,'total')):num(get(r,'goods'));
      d={no,soldAt,date:soldAt.slice(0,10),customerCode:String(get(r,'customerCode')??'').trim(),customerName:String(get(r,'customerName')??'').trim()||'Khách lẻ',note:String(get(r,'note')??'').trim(),total:Math.round(total),refunded:Math.round(num(get(r,'refunded'))),lines:[]};docs.set(no,d)}
    const price=num(get(r,'price')),discount=num(get(r,'discount'));
    d.lines.push({code,name:String(get(r,'name')??'').trim()||code,unit:String(get(r,'unit')??'').trim(),note:String(get(r,'lineNote')??'').trim(),qty,price,discount});
  }
  const returns=[...docs.values()].sort((a,b)=>a.soldAt.localeCompare(b.soldAt));
  return {returns,cancelled,badRows,from:returns[0]?.date||'',to:returns.at(-1)?.date||''};
}

// Warehouse of a line: where the product code exists (giấy first, PALLET always giấy);
// unknown codes go by name (nẹp → Kho nẹp, giấy / G… → Kho giấy, else Kho khác).
function lineSpace(states,line){
  if(isPalletCode(line.code))return 'giay';
  const key=codeKey(line.code);
  for(const s of SPACES)if(states[s]&&findProduct(states[s],key))return s;
  const t=fold(line.name+' '+line.code);
  return /\bnep\b|nẹp/.test(t)?'nep':/giay|^g[\s\d]/.test(t)?'giay':'khac';
}
const findCustomer=(state,r)=>(r.customerCode&&(state.customers||[]).find(c=>(c.legacyCodes||[]).includes(r.customerCode)))?.id||suggestCustomer(state.customers||[],{code:r.customerCode||r.customerName,name:r.customerName})||'';
// "129174" in the note = original invoice HD129174 when that invoice exists in the warehouse.
function refInvoice(state,note){
  const m=/(?:^|\D)(\d{5,6})(?:\D|$)/.exec(note||'');if(!m)return '';
  const no='HD'+m[1].padStart(6,'0');return (state.orders||[]).some(o=>String(o.orderNo).replace(/\.\d+$/,'')===no)?no:'';
}

// Plan for every warehouse. states: {giay,nep,khac}. Returns parts per warehouse plus skipped lists.
export function planReturns(states,parsed,{from=''}={}){
  const parts=Object.fromEntries(SPACES.map(s=>[s,{space:s,docs:[],customers:new Map(),products:new Map(),credit:0}]));
  const skipped={early:[],existing:[],closed:[]};
  for(const r of parsed.returns){
    if(from&&r.date<from){skipped.early.push(r.no);continue}
    const bySpace=new Map();for(const l of r.lines){const s=lineSpace(states,l);if(!bySpace.has(s))bySpace.set(s,[]);bySpace.get(s).push(l)}
    // Split credit by estimated line value when the goods belong to several warehouses.
    const weights=[...bySpace].map(([s,ls])=>[s,ls.reduce((n,l)=>n+l.qty*(l.price>0?l.price:1),0)]),sum=weights.reduce((n,[,w])=>n+w,0)||1;
    let left=r.total;
    weights.forEach(([s,w],k)=>{
      const state=states[s],part=parts[s];if(!state)return;
      const credit=k===weights.length-1?left:Math.round(r.total*w/sum);left-=credit;
      const docNo=bySpace.size>1?`${r.no}-${s.toUpperCase()}`:r.no;
      if((state.inventoryDocs||[]).some(d=>d.docNo===docNo)){skipped.existing.push(docNo);return}
      const through=state.periodClose?.through;if(through&&r.date<=through){skipped.closed.push(docNo);return}
      const ck=r.customerCode||'name:'+fold(r.customerName);
      if(!part.customers.has(ck))part.customers.set(ck,{key:ck,code:r.customerCode,name:r.customerName,existingId:findCustomer(state,r),docs:0});
      part.customers.get(ck).docs++;
      for(const l of bySpace.get(s)){const pk=codeKey(l.code);if(!part.products.has(pk))part.products.set(pk,{key:pk,code:l.code,name:l.name,unit:l.unit,existingId:findProduct(state,pk)?.id||''})}
      part.docs.push({...r,docNo,customerKey:ck,credit,lines:bySpace.get(s),refInvoice:refInvoice(state,r.note)});part.credit+=credit;
    });
  }
  for(const p of Object.values(parts)){p.customers=[...p.customers.values()];p.products=[...p.products.values()]}
  return {parts,skipped};
}

// Unit values of the lines: known (non-zero) prices are kept; the rest of the credit is spread
// over zero-price lines by the customer's latest price (or by quantity).
function lineValues(state,doc,customerId,productIds){
  const known=doc.lines.map(l=>l.price>0?Math.max(0,l.qty*l.price-(l.discount||0)):null);
  const rest=Math.max(0,doc.credit-known.reduce((n,v)=>n+(v||0),0));
  const weight=doc.lines.map((l,k)=>{if(known[k]!==null)return 0;const p=(state.lastPrices||[]).find(x=>x.customerId===customerId&&x.productId===productIds.get(codeKey(l.code)));return l.qty*(p?.unitPrice||1)});
  const total=weight.reduce((n,w)=>n+w,0);
  return doc.lines.map((l,k)=>known[k]!==null?known[k]:total?Math.round(rest*weight[k]/total):0);
}

// Apply one warehouse's part to its state. Returns counts.
export function applyReturns(state,part,{makeId,nextCustomerCode,batchId,source}){
  state.customers??=[];state.products??=[];state.inventoryDocs??=[];state.ledger??=[];
  const customerIds=new Map(),productIds=new Map();let createdCustomers=0,createdProducts=0;
  for(const c of part.customers){
    let target=state.customers.find(x=>x.id===c.existingId);
    if(!target){target={id:makeId('c'),code:nextCustomerCode(state.customers),name:c.name,phone:'',address:'',openingDebt:0,historicalSales:0,historicalNetSales:0,lastTransactionDate:''};state.customers.push(target);createdCustomers++}
    if(c.code)target.legacyCodes=[...new Set([...(target.legacyCodes||[]),c.code])];
    customerIds.set(c.key,target.id);
  }
  for(const p of part.products){
    let id=p.existingId||findProduct(state,p.key)?.id;
    if(!id){const pallet=isPalletCode(p.code);id=makeId('p');state.products.push({id,type:'Hàng hóa',group:pallet?'Khác':part.space==='giay'?'Giấy':part.space==='nep'?'Nẹp':'Khác',code:p.code,name:p.name||p.code,unit:p.unit||(pallet?'CÁI':part.space==='giay'?'TỜ':'CÁI'),purchasePrice:0,openingStock:0,reorder:0,defaultPrice:0,...(pallet?{trackStock:false}:{})});createdProducts++}
    productIds.set(p.key,id);
  }
  let docs=0,credit=0;
  for(const r of part.docs){
    if(state.inventoryDocs.some(d=>d.docNo===r.docNo))continue;
    const customerId=customerIds.get(r.customerKey),values=lineValues(state,r,customerId,productIds),id=makeId('ret');
    const lines=assignReceiptLots(state,r.lines.map((l,k)=>({id:makeId('l'),productId:productIds.get(codeKey(l.code)),qty:l.qty,unitCost:l.qty?Math.round(values[k]/l.qty):0,...(l.note?{note:l.note}:{}),...(l.name&&l.name!==state.products.find(p=>p.id===productIds.get(codeKey(l.code)))?.name?{label:l.name}:{})})),r.date);
    state.inventoryDocs.push({id,docNo:r.docNo,type:'receipt',reason:RETURN_REASON,returnSource:'KiotViet',customerId,date:r.date,soldAt:r.soldAt,status:'posted',supplier:'',note:r.note,creditAmount:r.credit,...(r.refInvoice?{refInvoice:r.refInvoice}:{}),...(r.refunded?{refunded:r.refunded}:{}),importBatch:batchId,importSource:source,lines});
    if(r.credit)state.ledger.push({id:makeId('ledger'),customerId,orderId:id,orderNo:r.docNo,date:r.date,amount:-r.credit,type:'sales_return',description:`Khách trả hàng ${r.docNo}${r.refInvoice?' (HĐ '+r.refInvoice+')':''}`});
    docs++;credit+=r.credit;
  }
  return {docs,credit,createdCustomers,createdProducts};
}

// "Xoá lần nhập này": remove the returns of one import (stock and debt come back).
export function undoReturns(state,batchId){
  const ids=new Set((state.inventoryDocs||[]).filter(d=>d.importBatch===batchId&&d.returnSource).map(d=>d.id));
  state.inventoryDocs=state.inventoryDocs.filter(d=>!ids.has(d.id));
  state.ledger=(state.ledger||[]).filter(e=>!ids.has(e.orderId));
  return ids.size;
}
export {SPACE_LABEL};
