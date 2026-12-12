import {postVoucher} from './cashbook.js';
import {nextOrderNo} from './legacy-sales.js';

export function saleAmounts(draft) {
  const subtotal=draft.lines.reduce((sum,line)=>sum+Number(line.qty)*Number(line.unitPrice),0);
  const discount=Number(draft.discount||0),paid=Number(draft.paid||0);
  return {subtotal,discount,total:subtotal-discount,paid,remaining:subtotal-discount-paid};
}

// Stage all entries before committing: an invalid receipt must not leave an order behind.
// commonReceipt: tiền thu trên hoá đơn ghi vào Sổ quỹ chung (common-cash.js) thay vì quỹ của kho.
export function postSale(state,draftId,date,makeId,space='',{commonReceipt=false}={}) {
  const draft=state.drafts.find(d=>d.id===draftId);
  if(!draft?.lines.length)throw Error('Đơn chưa có hàng hoặc đã được xác nhận.');
  if(!state.customers.some(c=>c.id===draft.customerId))throw Error('Vui lòng chọn khách hàng.');
  if(draft.lines.some(l=>!Number.isFinite(Number(l.qty))||Number(l.qty)<=0||!Number.isFinite(Number(l.unitPrice))||Number(l.unitPrice)<0))throw Error('Số lượng phải lớn hơn 0 và đơn giá không âm.');
  const amounts=saleAmounts(draft);
  if(Object.values(amounts).some(n=>!Number.isSafeInteger(n))||amounts.discount<0||amounts.discount>amounts.subtotal||amounts.paid<0||amounts.paid>amounts.total)throw Error('Số tiền phải là số nguyên đồng; giảm giá không vượt tiền hàng, thanh toán không vượt khách cần trả.');
  // Staged on copies of the lists it adds to (records themselves are not changed), so a failed
  // check leaves `state` untouched without copying the whole warehouse.
  const staged={...state,orders:[...state.orders],ledger:[...state.ledger],printJobs:[...(state.printJobs||[])],drafts:[...state.drafts],cashVouchers:[...(state.cashVouchers||[])],cashEntries:[...(state.cashEntries||[])]};
  const customer=state.customers.find(c=>c.id===draft.customerId);
  const previousDebt=Number(customer.openingDebt||0)+state.ledger.filter(entry=>entry.customerId===draft.customerId).reduce((sum,entry)=>sum+Number(entry.amount||0),0);
  const order={id:makeId('order'),orderNo:nextOrderNo(state,space),date,customerId:draft.customerId,lines:JSON.parse(JSON.stringify(draft.lines)),note:draft.note,...amounts,previousDebt,accountId:amounts.paid?draft.accountId:'',status:'confirmed',soldAt:new Date().toISOString()};
  staged.orders.push(order);
  order.sourceDraftId=draftId;
  staged.ledger.push({id:makeId('ledger'),customerId:order.customerId,orderId:order.id,orderNo:order.orderNo,date,amount:order.total,type:'sale_debt',description:`Ghi nợ ${order.orderNo}`});
  if(amounts.paid>0&&commonReceipt){order.receiptSpace='soquy';order.receiptId='rc-'+order.id}
  else if(amounts.paid>0){
    const voucher=postVoucher(staged,{kind:'receipt',date,accountId:draft.accountId,reason:'customer',customerId:order.customerId,amount:amounts.paid,note:`Thu tiền bán hàng ${order.orderNo}`},makeId);
    voucher.saleOrderId=order.id;voucher.saleOrderNo=order.orderNo;order.receiptId=voucher.id;order.receiptNo=voucher.no;
  }
  staged.printJobs.push({id:makeId('print'),orderId:order.id,status:'ready'});
  staged.drafts=staged.drafts.filter(d=>d.id!==draftId);
  Object.assign(state,staged);
  return order;
}
