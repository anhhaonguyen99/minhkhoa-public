import {saleAmounts} from './sales-payment.js';

import {postVoucher} from './cashbook.js';

// commonReceipt: tiền thu ghi ở Sổ quỹ chung (common-cash.js đồng bộ phiếu "rc-<id>" sau khi lưu).
export function reviseSale(state, orderId, changes, makeId, {commonReceipt = false} = {}) {
  const original = state.orders.find(order => order.id === orderId);
  if (!original) throw Error('Không tìm thấy đơn bán.');
  if((state.inventoryDocs||[]).some(d=>d.returnOrderId===orderId&&d.status!=='cancelled'))throw Error('Hóa đơn đã có trả hàng không được sửa trực tiếp.');
  if(original.status==='cancelled')throw Error('Hoá đơn đã huỷ, không sửa được.');
  const staged = structuredClone(state);
  const order = staged.orders.find(row => row.id === orderId);
  const date = String(changes.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw Error('Ngày chứng từ không hợp lệ.');
  if (!staged.customers.some(customer => customer.id === changes.customerId)) throw Error('Chọn khách hàng hợp lệ.');
  if (!Array.isArray(changes.lines) || !changes.lines.length) throw Error('Đơn bán phải có ít nhất một dòng hàng.');
  for (const line of changes.lines) {
    if (!staged.products.some(product => product.id === line.productId) || !Number.isFinite(line.qty) || line.qty <= 0 || !Number.isSafeInteger(line.unitPrice) || line.unitPrice < 0) throw Error('Mã hàng, số lượng hoặc đơn giá không hợp lệ.');
  }
  const amounts = saleAmounts(changes);
  if (Object.values(amounts).some(value => !Number.isSafeInteger(value)) || amounts.discount < 0 || amounts.discount > amounts.subtotal || amounts.paid < 0 || amounts.paid > amounts.total) throw Error('Giảm giá hoặc thanh toán không hợp lệ.');
  const oldReceipt = staged.cashVouchers.find(voucher => voucher.id === order.receiptId || voucher.saleOrderId === orderId);
  // Mã cố định cho các dòng sinh lại khi sửa (dòng công nợ, phiếu thu kèm hoá đơn): dùng lại mã cũ, chưa có thì
  // lấy mã theo hoá đơn. Hai người sửa cùng một hoá đơn cùng lúc sẽ ghi đè lên đúng một dòng thay vì mỗi người
  // thêm một dòng mã mới (lỗi lặp "Bán hàng" 2 lần trong công nợ khách, HD132117.03 ngày 11/12/2026).
  const oldSale = staged.ledger.find(entry => entry.orderId === orderId && entry.type === 'sale_debt');
  const fixed = {cv:oldReceipt?.id || `cv-sale-${orderId}`, ce:(oldReceipt && staged.cashEntries.find(entry => entry.voucherId === oldReceipt.id)?.id) || `ce-sale-${orderId}`, ledger:(oldReceipt && staged.ledger.find(entry => entry.orderId === oldReceipt.id)?.id) || `ledger-pay-${orderId}`};
  const stableId = prefix => { const id = fixed[prefix]; if (id) { delete fixed[prefix]; return id; } return makeId(prefix); };
  if (oldReceipt) {
    staged.cashVouchers = staged.cashVouchers.filter(voucher => voucher.id !== oldReceipt.id);
    staged.cashEntries = staged.cashEntries.filter(entry => entry.voucherId !== oldReceipt.id);
    staged.ledger = staged.ledger.filter(entry => entry.orderId !== oldReceipt.id);
  }
  staged.ledger = staged.ledger.filter(entry => !(entry.orderId === orderId && entry.type === 'sale_debt'));
  const previousDebt = Number(staged.customers.find(customer => customer.id === changes.customerId)?.openingDebt || 0)
    + staged.ledger.filter(entry => entry.customerId === changes.customerId && entry.date <= date).reduce((sum, entry) => sum + Number(entry.amount || 0), 0);
  // Like the old software: every real change bumps the suffix (.01, .02…) and keeps the previous version.
  const before = {date:order.date, customerId:order.customerId, lines:order.lines, note:order.note||'', discount:Number(order.discount||0), paid:Number(order.paid||0), accountId:order.accountId||''};
  const after = {date, customerId:changes.customerId, lines:changes.lines, note:String(changes.note||''), discount:amounts.discount, paid:amounts.paid, accountId:amounts.paid ? changes.accountId : ''};
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    const base = String(order.orderNo).replace(/\.\d+$/, ''), revision = Number(/\.(\d+)$/.exec(order.orderNo)?.[1] || 0) + 1;
    order.revisions = [...(order.revisions || []), {orderNo:order.orderNo, date:order.date, customerId:order.customerId, lines:structuredClone(order.lines), note:order.note||'', subtotal:order.subtotal, discount:order.discount, total:order.total, paid:order.paid, replacedAt:new Date().toISOString()}];
    order.orderNo = `${base}.${String(revision).padStart(2,'0')}`;
  }
  const common = commonReceipt || original.receiptSpace === 'soquy';
  Object.assign(order, {date, customerId:changes.customerId, lines:structuredClone(changes.lines), note:String(changes.note || ''), ...amounts, previousDebt, accountId:amounts.paid ? changes.accountId : '', receiptId:undefined, receiptNo:undefined});
  delete order.receiptSpace;
  if (common && amounts.paid > 0) { order.receiptSpace = 'soquy'; order.receiptId = 'rc-' + orderId; }
  staged.ledger.push({id:original.ledgerId || oldSale?.id || `ledger-sale-${orderId}`, customerId:order.customerId, orderId, orderNo:order.orderNo, date, amount:amounts.total, type:'sale_debt', description:`Ghi nợ ${order.orderNo}`});
  if (amounts.paid > 0 && !common) {
    const voucher = postVoucher(staged, {kind:'receipt', date, accountId:changes.accountId, reason:'customer', customerId:changes.customerId, amount:amounts.paid, note:`Thu tiền bán hàng ${order.orderNo}`}, stableId);
    if (oldReceipt) voucher.no = oldReceipt.no;
    voucher.saleOrderId = orderId;
    voucher.saleOrderNo = order.orderNo;
    order.receiptId = voucher.id;
    order.receiptNo = voucher.no;
    const payment = staged.ledger.find(entry => entry.orderId === voucher.id);
    if (payment) { payment.orderNo = voucher.no; payment.description = `Thu tiền khách hàng ${voucher.no}`; }
  }
  Object.assign(state, staged);
  return state.orders.find(row => row.id === orderId);
}

// Delete a sale (admin). Removes the order with everything it created: its debt entry, the
// receipt voucher of a payment at sale time (with its cash and debt entries) and its print
// job. A copy of the order, the reason, who and when are kept in state.deletedDocs.
export function deleteSale(state, orderId, {reason, by = '', at = new Date().toISOString()}) {
  const order = state.orders.find(o => o.id === orderId);
  if (!order) throw Error('Không tìm thấy hoá đơn.');
  if (!String(reason || '').trim()) throw Error('Cần ghi lý do xoá hoá đơn.');
  if ((state.inventoryDocs || []).some(d => d.returnOrderId === orderId && d.status !== 'cancelled')) throw Error('Hoá đơn đã có trả hàng, không xoá được. Huỷ / xoá phiếu trả hàng trước hoặc dùng phiếu điều chỉnh.');
  const staged = structuredClone(state);
  const receipt = (staged.cashVouchers || []).find(v => v.id === order.receiptId || v.saleOrderId === orderId);
  staged.orders = staged.orders.filter(o => o.id !== orderId);
  staged.ledger = (staged.ledger || []).filter(e => e.orderId !== orderId && !(receipt && e.orderId === receipt.id));
  if (receipt) {
    staged.cashVouchers = staged.cashVouchers.filter(v => v.id !== receipt.id);
    staged.cashEntries = (staged.cashEntries || []).filter(e => e.voucherId !== receipt.id);
  }
  staged.printJobs = (staged.printJobs || []).filter(j => j.orderId !== orderId);
  staged.deletedDocs = [...(staged.deletedDocs || []), {id: 'deleted-' + orderId, kind: 'order', docNo: order.orderNo, date: order.date, customerId: order.customerId, total: Number(order.total || 0), reason: String(reason).trim(), by, at, data: structuredClone(order), receipt: receipt ? structuredClone(receipt) : null}];
  return staged;
}
