import {dataVersion} from './warehouse.js';
// Never fall back to another customer's price or to unassigned legacy records.
// lastPrices holds the latest price imported from the old software (one row per customer + product).
// Invoices grouped by customer once (per version of the data), then each customer + product
// list is built when first asked for: the product picker asks for every product it shows, and
// scanning all invoices for each of them took about a second with 40k invoices.
const indexCache=new WeakMap();
function customerIndex(state){
 const orders=state.orders||[],prices=state.lastPrices||[],hit=indexCache.get(state);
 if(hit&&hit.v===dataVersion()&&hit.orders===orders&&hit.no===orders.length&&hit.prices===prices&&hit.np===prices.length)return hit;
 const byCustomer=new Map(),add=(m,k,x)=>{let l=m.get(k);if(!l)m.set(k,l=[]);l.push(x)};
 for(const o of orders)if(o.status!=='cancelled')add(byCustomer,o.customerId,o);
 const imported=new Map();for(const x of prices)add(imported,x.customerId,x);
 const entry={v:dataVersion(),orders,no:orders.length,prices,np:prices.length,byCustomer,imported,lists:new Map()};
 indexCache.set(state,entry);return entry;
}
export function customerProductSales(state,productId,customerId){
 if(!customerId)return [];
 const idx=customerIndex(state);
 // All lists of one customer are built in one pass over the customer's invoices (the picker
 // asks for every product it shows; filtering the invoices again for each product took ~1 s).
 let byProduct=idx.lists.get(customerId);
 if(!byProduct){
  byProduct=new Map();const add=(pid,x)=>{let l=byProduct.get(pid);if(!l)byProduct.set(pid,l=[]);l.push(x)};
  for(const o of idx.byCustomer.get(customerId)||[])for(const l of o.lines||[])add(l.productId,{...l,date:o.date,at:o.soldAt||o.createdAt||'',orderId:o.id,orderNo:o.orderNo});
  for(const x of idx.imported.get(customerId)||[])add(x.productId,{productId:x.productId,qty:x.qty,unitPrice:x.unitPrice,palletCode:'',date:x.date,orderId:'',orderNo:x.invoice,legacy:true});
  for(const list of byProduct.values())list.sort((a,b)=>b.date.localeCompare(a.date)||String(b.orderNo).localeCompare(String(a.orderNo)));
  idx.lists.set(customerId,byProduct);
 }
 return (byProduct.get(productId)||[]).slice();
}
