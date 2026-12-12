// Edit or delete a posted return (phiếu trả hàng): from a sale (returnOrderId) or imported
// from KiotViet (returnSource). Stock and customer debt follow the change; a copy of the old
// version is kept (editHistory / deletedDocs) and nothing may push a pallet below zero.
import {palletLedger} from './warehouse.js';

export const isReturnDoc=d=>!!(d&&(d.returnOrderId||d.returnSource));
// TẠM THỜI (sẽ tắt): cho sửa / huỷ / xoá mọi phiếu trả kể cả khi hàng đã bán / xuất tiếp. Tồn kho được
// phép âm như khi bán vượt tồn (quy tắc đang có), công nợ tính lại theo sổ; chỉ còn chặn kỳ đã khoá sổ,
// ngày trả trước ngày bán, trả vượt số đã bán của hoá đơn. Tắt: đổi thành false.
export const RETURN_FREE=true;
const round=n=>Math.round(Number(n||0));

// Pallets of the given products that end below zero after the change (and were not already).
export function negativePallets(before,after,productIds){
  const out=[];
  for(const pid of productIds){
    const p=after.products.find(x=>x.id===pid);if(!p||p.trackStock===false)continue;
    const was=palletLedger(before,p).balances;
    for(const [code,qty] of palletLedger(after,p).balances)if(qty<-1e-9&&qty<(was.get(code)||0)-1e-9)out.push(`${p.code} (${code}) âm ${-qty}`);
  }
  return out;
}
// Sales / issues that took goods from this return's pallets before `date`.
function earlierUse(state,doc,date){
  const codes=new Set(doc.lines.map(l=>l.palletCode).filter(Boolean));if(!codes.size)return '';
  const o=state.orders.find(o=>o.date<date&&o.lines.some(l=>codes.has(l.palletCode)));if(o)return o.orderNo;
  const d=state.inventoryDocs.find(d=>d.id!==doc.id&&d.type!=='receipt'&&d.date<date&&(d.lines||[]).some(l=>codes.has(l.palletCode)));return d?d.docNo:'';
}
function snapshot(d){return {customerId:d.customerId||'',date:d.date,creditAmount:d.creditAmount,note:d.note||'',returnReason:d.returnReason||'',lines:d.lines.map(l=>({id:l.id,productId:l.productId,qty:l.qty,...(l.note?{note:l.note}:{}),...(l.unitPrice!==undefined?{unitPrice:l.unitPrice}:{})}))}}

export function deleteReturn(state,docId,{reason,by='',at=new Date().toISOString()}){
  const doc=(state.inventoryDocs||[]).find(d=>d.id===docId);
  if(!isReturnDoc(doc))throw Error('Không tìm thấy phiếu trả hàng.');
  if(!String(reason||'').trim())throw Error('Cần ghi lý do xoá phiếu trả.');
  const staged=structuredClone(state);
  staged.inventoryDocs=staged.inventoryDocs.filter(d=>d.id!==docId);
  staged.ledger=(staged.ledger||[]).filter(e=>e.orderId!==docId);
  const bad=RETURN_FREE?[]:negativePallets(state,staged,new Set(doc.lines.map(l=>l.productId)));
  if(bad.length)throw Error('Hàng của phiếu trả đã được bán/xuất, xoá sẽ làm tồn kho âm: '+bad.slice(0,3).join('; ')+'.');
  staged.deletedDocs=[...(staged.deletedDocs||[]),{id:'deleted-'+docId,kind:'return',docNo:doc.docNo,date:doc.date,customerId:doc.customerId,total:round(doc.creditAmount),reason:String(reason).trim(),by,at,data:structuredClone(doc)}];
  return staged;
}

// input: {date, note, returnReason, credit, qty:{lineId:newQty}}; a line set to 0 is removed.
export function editReturn(state,docId,input,{by='',at=new Date().toISOString()}={}){
  const doc=(state.inventoryDocs||[]).find(d=>d.id===docId);
  if(!isReturnDoc(doc))throw Error('Không tìm thấy phiếu trả hàng.');
  if(doc.status==='cancelled')throw Error('Phiếu trả đã huỷ, không sửa được.');
  const date=input.date||doc.date;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('Ngày không hợp lệ.');
  if(doc.returnOrderId){const order=state.orders.find(o=>o.id===doc.returnOrderId);if(order&&date<order.date)throw Error('Ngày trả không được trước ngày bán '+order.orderNo+'.')}
  const lines=[];let autoCredit=0,changedQty=false;
  for(const l of doc.lines){
    const q=input.qty&&l.id in input.qty?Number(input.qty[l.id]):Number(l.qty);
    if(!Number.isFinite(q)||q<0)throw Error('Số lượng không hợp lệ.');
    if(Math.abs(q-Number(l.qty))>1e-9)changedQty=true;
    if(q<=0)continue;
    const ratio=Number(l.qty)?q/Number(l.qty):0,next={...l,qty:q};
    if(input.notes&&l.id in input.notes){const n=String(input.notes[l.id]||'').trim();if(n)next.note=n;else delete next.note}
    const price=input.price&&l.id in input.price?Number(input.price[l.id]):NaN;
    if(input.price&&l.id in input.price){ // đơn giá sửa tay: tiền giảm nợ của dòng = SL × đơn giá
      if(!Number.isFinite(price)||price<0)throw Error('Đơn giá không hợp lệ.');
      next.unitPrice=price;next.creditAmount=round(q*price);autoCredit+=next.creditAmount}
    else if(Number.isFinite(Number(l.creditAmount))){next.creditAmount=round(Number(l.creditAmount)*ratio);autoCredit+=next.creditAmount}
    lines.push(next);
  }
  if(!lines.length)throw Error('Phiếu trả phải còn ít nhất 1 dòng hàng. Muốn bỏ cả phiếu thì dùng Xoá phiếu trả.');
  const lineCredit=lines.every(l=>Number.isFinite(Number(l.creditAmount)));
  // Đổi khách: chỉ phiếu không trả theo hoá đơn (khách của phiếu theo hoá đơn là khách của hoá đơn).
  const customerId=input.customerId||doc.customerId;
  if(customerId!==doc.customerId){
    if(doc.returnOrderId)throw Error('Phiếu trả theo hoá đơn '+(doc.returnOrderNo||'')+': khách là khách của hoá đơn, không đổi được.');
    if(Number(doc.refunded||0)>0)throw Error('Phiếu trả đã chi hoàn tiền cho khách, không đổi khách được.');
    if(!(state.customers||[]).some(x=>x.id===customerId))throw Error('Không tìm thấy khách hàng.');
  }
  let credit=input.credit===undefined||input.credit===''?(lineCredit?autoCredit:round(doc.creditAmount)):round(input.credit);
  if(!Number.isFinite(credit)||credit<0)throw Error('Số tiền giảm công nợ không hợp lệ.');
  if(lineCredit&&credit!==autoCredit){ // keep line credits summing to the doc credit
    const base=autoCredit||1;let left=credit;lines.forEach((l,i)=>{l.creditAmount=i===lines.length-1?left:round(Number(l.creditAmount)*credit/base);left-=l.creditAmount});
  }
  const when=earlierUse(state,{...doc,lines},date);
  if(!RETURN_FREE&&date>doc.date&&when)throw Error(`Hàng của phiếu trả đã được dùng ở ${when} trước ngày ${date.split('-').reverse().join('/')}. Không đổi ngày muộn hơn được.`);
  const staged=structuredClone(state),target=staged.inventoryDocs.find(d=>d.id===docId);
  const updated={...target,customerId,date,lines,creditAmount:credit,...(input.at?{soldAt:input.at}:{}),note:input.note??target.note??'',...(input.returnReason!==undefined&&target.returnOrderId?{returnReason:String(input.returnReason).trim()||target.returnReason}:{}),editedAt:at,editedBy:by,editHistory:[...(target.editHistory||[]),{at,by,before:snapshot(target)}]};
  Object.keys(target).forEach(k=>delete target[k]);Object.assign(target,updated);
  const ledger=(staged.ledger||[]).filter(e=>e.orderId===docId);
  if(ledger.length){ledger[0].amount=-credit;ledger[0].date=date;ledger[0].customerId=customerId;staged.ledger=staged.ledger.filter(e=>e.orderId!==docId||e===ledger[0]);if(!credit)staged.ledger=staged.ledger.filter(e=>e!==ledger[0])}
  else if(credit)staged.ledger.push({id:docId+'-ledger',customerId,orderId:docId,orderNo:doc.docNo,date,amount:-credit,type:'sales_return',description:'Khách trả hàng '+(doc.returnOrderNo||doc.docNo)});
  if(!RETURN_FREE&&(changedQty||date!==doc.date)){const bad=negativePallets(state,staged,new Set(doc.lines.map(l=>l.productId)));if(bad.length)throw Error('Hàng của phiếu trả đã được bán/xuất, giảm số lượng sẽ làm tồn kho âm: '+bad.slice(0,3).join('; ')+'.')}
  return staged;
}
