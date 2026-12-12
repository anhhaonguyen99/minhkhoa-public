// Explicit unassigned stock is distinct from legacy receipts without a recorded lot.
export const LOOSE_STOCK='Hàng rời (không pallet)';
export const isPallet=p=>String(p?.code||'').trim().toLowerCase()==='pallet';
const dateOK=value=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&!Number.isNaN(Date.parse(value+'T00:00:00Z'));
export const debtBalance=(s,id)=>Number(s.customers.find(c=>c.id===id)?.openingDebt||0)+(s.ledger||[]).filter(l=>l.customerId===id).reduce((n,l)=>n+Number(l.amount),0);
export function moneyInput(value){const raw=String(value).trim().replace(/[₫đ\s]/g,'');if(!/^\d+(?:\.\d{3})*$/.test(raw))throw Error('Nhập số tiền nguyên đồng, ví dụ 600.000.');const number=Number(raw.replace(/\./g,''));if(!Number.isSafeInteger(number))throw Error('Số tiền không hợp lệ.');return number;}
export function postDebtAdjustment(s,input,id){
 if((s.debtAdjustments||[]).some(d=>d.id===id))return s.debtAdjustments.find(d=>d.id===id);
 const amount=Number(input.amount),kind=input.kind;
 if(!s.customers.some(c=>c.id===input.customerId)||!dateOK(input.date)||!Number.isSafeInteger(amount)||amount<=0||!['increase','decrease','discount'].includes(kind)||!input.reason?.trim())throw Error('Chọn khách hàng, ngày, lý do và số tiền lớn hơn 0.');
 const rows=s.debtAdjustments||[],prefix=kind==='discount'?'CK':'DC',number=Math.max(Number(s.periodClose?.floors?.[prefix]||0),...rows.filter(d=>d.docNo.startsWith(prefix)).map(d=>Number(d.docNo.slice(2))||0))+1;
 const doc={id,docNo:prefix+String(number).padStart(5,'0'),customerId:input.customerId,date:input.date,kind,amount:kind==='increase'?amount:-amount,reason:input.reason.trim(),status:'posted',createdAt:new Date().toISOString(),...(input.at?{soldAt:input.at}:{})};
 s.debtAdjustments??=[];s.debtAdjustments.push(doc);s.ledger.push({id:id+'-ledger',customerId:doc.customerId,orderId:id,orderNo:doc.docNo,date:doc.date,amount:doc.amount,type:kind==='discount'?'payment_discount':'debt_adjustment',description:doc.reason});return doc;
}
export function returnedQty(s,orderId,lineId){return (s.inventoryDocs||[]).filter(d=>d.returnOrderId===orderId&&d.status!=='cancelled').flatMap(d=>d.lines).filter(l=>l.sourceLineId===lineId).reduce((n,l)=>n+Number(l.qty),0)}
// Allocate invoice-level discount to original lines once, then use cumulative
// rounding for partial returns so returning everything credits exactly the invoice.
export function lineNetAmounts(order){
 const gross=order.lines.map(l=>Number(l.qty)*Number(l.unitPrice)),subtotal=gross.reduce((a,b)=>a+b,0),net=subtotal-Number(order.discount||0);
 if(!subtotal)return gross.map(()=>0);
 const exact=gross.map(n=>n*net/subtotal),values=exact.map(Math.floor);let remainder=Math.round(net-values.reduce((a,b)=>a+b,0));
 const indexes=exact.map((n,i)=>({i,f:n-values[i]})).sort((a,b)=>b.f-a.f||a.i-b.i);for(let i=0;i<remainder;i++)values[indexes[i%indexes.length].i]++;
 return values;
}
export function quoteReturn(s,orderId,items){
 if(items.some(i=>!Number.isFinite(Number(i.qty))||Number(i.qty)<0))throw Error('Số lượng trả không hợp lệ.');
 const order=s.orders.find(o=>o.id===orderId&&o.status!=='cancelled');if(!order)throw Error(s.periodClose?.through&&orderId?'Hóa đơn gốc đã chốt sổ, không lập phiếu trả được. Dùng phiếu điều chỉnh công nợ và nhập kho nếu cần.':'Chọn hóa đơn gốc.');
 const net=lineNetAmounts(order),seen=new Set();let credit=0;
 const lines=items.filter(i=>Number(i.qty)>0).map(item=>{
   const i=order.lines.findIndex(l=>l.id===item.sourceLineId),original=order.lines[i],qty=Number(item.qty);
   if(!original||seen.has(original.id)||!Number.isFinite(qty)||qty<=0)throw Error('Dòng trả hàng không hợp lệ.');seen.add(original.id);
   const previous=returnedQty(s,orderId,original.id);if(previous+qty>Number(original.qty)+1e-8)throw Error('Số lượng trả vượt số đã bán còn được trả.');
   const amount=Math.round(net[i]*(previous+qty)/Number(original.qty))-Math.round(net[i]*previous/Number(original.qty));credit+=amount;
   return {...item,productId:original.productId,qty,unitCost:Number(original.unitPrice),creditAmount:amount};
 });
 if(!lines.length)throw Error('Nhập số lượng hàng khách trả.');return {order,lines,credit};
}
export function newLotCode(s,product,date,used=new Set()){
 const base=String(product.code).replace(/\s+/g,'').toUpperCase()+'-'+date.slice(8,10)+date.slice(5,7)+date.slice(2,4);
 const codes=new Set([...(s.inventoryDocs||[]),...(s.purchaseDrafts||[])].flatMap(d=>(d.lines||[]).map(l=>l.palletCode)));for(const code of used)codes.add(code);
 let n=1;while(codes.has(base+'-'+String(n).padStart(2,'0')))n++;const code=base+'-'+String(n).padStart(2,'0');used.add(code);return code;
}
// Each stocked receipt/return line receives its own lot, independently of PALLET items.
export function assignReceiptLots(s,lines,date){
 const used=new Set();
 return structuredClone(lines).map(line=>{
   const product=s.products.find(p=>p.id===line.productId);
   delete line.palletForLineId;
   if(product?.trackStock===false)return {...line,noPallet:true,palletCode:'',autoPallet:false};
   return {...line,noPallet:false,autoPallet:true,palletCode:newLotCode(s,product,date,used)};
 });
}
// Số phiếu trả tiếp theo: TH + số lớn nhất + 1, giữ số chữ số đang dùng (phiếu KiotViet: TH009059 → TH009060).
export function nextReturnNo(s){
 const nos=(s.inventoryDocs||[]).map(d=>/^TH(\d+)$/.exec(d.docNo||'')).filter(Boolean),top=nos.reduce((a,m)=>Number(m[1])>Number(a?.[1]||-1)?m:a,null);
 const n=Math.max(Number(s.periodClose?.floors?.TH||0),top?Number(top[1]):0)+1;return 'TH'+String(n).padStart(Math.max(5,top?top[1].length:0),'0');
}
export function postReturn(s,input,id){
 const existing=s.inventoryDocs.find(d=>d.id===id);if(existing)return existing;
 const {order,lines,credit}=quoteReturn(s,input.orderId,input.lines);
 if(!dateOK(input.date)||input.date<order.date||!input.reason?.trim())throw Error('Ngày trả không được trước ngày bán; cần nhập lý do.');
 const staged=structuredClone(s),prepared=lines.map(l=>({...l,id:id+'-'+l.sourceLineId}));
 const numbered=assignReceiptLots(staged,prepared,input.date);
 const doc={id,docNo:nextReturnNo(s),type:'receipt',reason:'Khách trả hàng',returnReason:input.reason.trim(),returnOrderId:order.id,returnOrderNo:order.orderNo,customerId:order.customerId,date:input.date,soldAt:input.at||new Date().toISOString(),status:'posted',note:input.note||'',creditAmount:credit,lines:numbered};
 staged.inventoryDocs.push(doc);staged.ledger.push({id:id+'-ledger',customerId:order.customerId,orderId:id,orderNo:doc.docNo,date:doc.date,amount:-credit,type:'sales_return',description:'Khách trả hàng '+order.orderNo});
 Object.assign(s,staged);return doc;
}
export function validateReturns(s,base={}){
 const through=s.periodClose?.through||'',same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 // Indexed once: scanning every invoice per return (and every return per invoice) was too slow
 // with tens of thousands of invoices.
 const returns=(s.inventoryDocs||[]).filter(d=>d.returnOrderId&&d.status!=='cancelled'),baseReturns=(base.inventoryDocs||[]).filter(d=>d.returnOrderId);
 if(!returns.length&&!baseReturns.length)return;
 const orders=new Map((s.orders||[]).map(o=>[o.id,o])),docs=new Map((s.inventoryDocs||[]).map(d=>[d.id,d])),baseDocs=new Map(baseReturns.map(d=>[d.id,d]));
 const returned=new Map(),returnedOrders=new Set();
 for(const d of returns){returnedOrders.add(d.returnOrderId);for(const l of d.lines){const k=d.returnOrderId+'\u0001'+l.sourceLineId;returned.set(k,(returned.get(k)||0)+Number(l.qty))}}
 for(const doc of returns){const order=orders.get(doc.returnOrderId);if(!order&&through){if(same(doc,baseDocs.get(doc.id)))continue;throw Error('Hóa đơn gốc '+(doc.returnOrderNo||'')+' đã chốt sổ, không lập hoặc sửa phiếu trả được.')}if(!order)throw Error('Thiếu hóa đơn gốc của phiếu trả.');for(const l of doc.lines){const original=order.lines.find(x=>x.id===l.sourceLineId);if(!original||original.productId!==l.productId||(returned.get(order.id+'\u0001'+l.sourceLineId)||0)>Number(original.qty)+1e-8)throw Error('Tổng trả vượt số đã bán. Tải lại dữ liệu để kiểm tra.');}}
 const deleted=new Set((s.deletedDocs||[]).map(x=>x.id));
 for(const old of baseReturns)if(!(through&&old.date<=through)){const current=docs.get(old.id);if(current?(current.editedAt&&current.editedAt!==old.editedAt):deleted.has('deleted-'+old.id))continue;if(JSON.stringify(current)!==JSON.stringify(old))throw Error('Phiếu trả đã ghi sổ không được sửa/xóa trực tiếp.');}
 for(const old of base.orders||[])if(returnedOrders.has(old.id)&&!(through&&old.date<=through)){const current=orders.get(old.id);if(JSON.stringify(current)!==JSON.stringify(old))throw Error('Hóa đơn đã có trả hàng không được sửa trực tiếp.');}
}

// Kết chuyển công nợ từ khách A sang khách B (số KC…): một cặp phiếu công nợ cùng số, giảm nợ A và
// tăng nợ B đúng số tiền; không cần duyệt. Huỷ / xoá một phiếu thì cả cặp đi cùng (doc-cancel.js).
export function postDebtTransfer(s,{fromId,toId,date,at='',amount,note=''},makeId){
  const a=s.customers.find(c=>c.id===fromId),b=s.customers.find(c=>c.id===toId),value=Number(amount);
  if(!a||!b)throw Error('Chọn khách giảm nợ và khách tăng nợ.');
  if(a.id===b.id)throw Error('Hai khách phải khác nhau.');
  if(!dateOK(date))throw Error('Nhập thời gian hợp lệ.');
  if(!Number.isSafeInteger(value)||value<=0)throw Error('Số tiền kết chuyển phải là số nguyên đồng lớn hơn 0.');
  const rows=s.debtAdjustments||[],number=Math.max(Number(s.periodClose?.floors?.KC||0),...rows.map(d=>/^KC(\d+)$/.exec(d.docNo||'')?.[1]).filter(Boolean).map(Number),0)+1;
  const docNo='KC'+String(number).padStart(5,'0'),idA=makeId('kc'),idB=makeId('kc'),reason=`Kết chuyển công nợ từ ${a.name} sang ${b.name}`+(String(note).trim()?' · '+String(note).trim():'');
  const base={docNo,date,kind:'transfer',reason,status:'posted',createdAt:new Date().toISOString(),...(at?{soldAt:at}:{}),transfer:{from:a.id,to:b.id,fromName:a.name,toName:b.name}};
  const docs=[{...base,id:idA,customerId:a.id,amount:-value,pairId:idB},{...base,id:idB,customerId:b.id,amount:value,pairId:idA}];
  s.debtAdjustments??=[];s.ledger??=[];
  for(const d of docs){s.debtAdjustments.push(d);s.ledger.push({id:d.id+'-ledger',customerId:d.customerId,orderId:d.id,orderNo:docNo,date,amount:d.amount,type:'debt_transfer',description:reason})}
  return docs;
}
