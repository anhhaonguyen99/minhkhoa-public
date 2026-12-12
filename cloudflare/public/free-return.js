// Phiếu trả hàng không cần chọn hoá đơn: chọn khách, nhập mã hàng, số lượng, đơn giá (mặc định giá bán
// gần nhất cho khách đó, sửa được). Hàng nhập lại kho vào pallet mới (như phiếu trả nhập từ KiotViet),
// công nợ khách giảm đúng tổng tiền. Phiếu có returnSource 'Nhập tay' nên sửa / huỷ / xoá như mọi phiếu trả.
import {modal} from './compact-ui.js';
import {esc} from './workspace-redesign.js';
import {assignReceiptLots,debtBalance,nextReturnNo} from './commerce-actions.js';
import {customerProductSales} from './product-history.js';
import {moneyValue,parseMoney} from './money-field.js';
import {timeField,readTime} from './debt-adjust-edit.js';

const fmt=n=>new Intl.NumberFormat('vi-VN').format(Math.round(Number(n||0)));
const isDate=d=>/^\d{4}-\d{2}-\d{2}$/.test(String(d||''));

// Giá bán gần nhất của mã hàng cho khách (hoá đơn hoặc giá cũ KiotViet), không có thì giá bán mặc định.
export function lastPrice(s,customerId,productId){
  const last=customerProductSales(s,productId,customerId)[0];
  if(last&&Number.isFinite(Number(last.unitPrice)))return Number(last.unitPrice);
  return Number(s.products.find(p=>p.id===productId)?.defaultPrice||0);
}

// input: {customerId, date, reason, note, lines:[{productId, qty, price}]}. s sửa tại chỗ.
export function postFreeReturn(s,input,id){
  const existing=(s.inventoryDocs||[]).find(d=>d.id===id);if(existing)return existing;
  if(!s.customers.some(c=>c.id===input.customerId))throw Error('Chọn khách hàng trả hàng.');
  if(!isDate(input.date))throw Error('Nhập ngày trả hợp lệ.');
  const t=s.periodClose?.through;if(t&&input.date<=t)throw Error('Sổ đã chốt đến '+t.split('-').reverse().join('/')+': chọn ngày trả sau ngày đó.');
  if(!String(input.reason||'').trim())throw Error('Cần nhập lý do trả.');
  const rows=(input.lines||[]).filter(l=>l.productId||Number(l.qty));
  if(!rows.length)throw Error('Nhập ít nhất một dòng hàng.');
  rows.forEach((l,i)=>{
    if(!s.products.some(p=>p.id===l.productId))throw Error(`Dòng ${i+1}: chọn mã hàng.`);
    if(!Number.isFinite(Number(l.qty))||Number(l.qty)<=0)throw Error(`Dòng ${i+1}: số lượng phải lớn hơn 0.`);
    if(!Number.isSafeInteger(Number(l.price))||Number(l.price)<0)throw Error(`Dòng ${i+1}: đơn giá không hợp lệ.`);
  });
  const prepared=rows.map((l,i)=>{const qty=Number(l.qty),price=Number(l.price);return {id:id+'-'+(i+1),productId:l.productId,qty,unitCost:price,unitPrice:price,creditAmount:Math.round(qty*price),...(l.note?{note:String(l.note).slice(0,120)}:{})}});
  const credit=prepared.reduce((n,l)=>n+l.creditAmount,0);
  const lines=assignReceiptLots(s,prepared,input.date);
  const doc={id,docNo:nextReturnNo(s),type:'receipt',reason:'Khách trả hàng',returnSource:'Nhập tay',returnReason:String(input.reason).trim(),customerId:input.customerId,date:input.date,soldAt:input.at||new Date().toISOString(),status:'posted',supplier:'',note:String(input.note||'').trim(),creditAmount:credit,lines};
  s.inventoryDocs.push(doc);
  if(credit)(s.ledger??=[]).push({id:id+'-ledger',customerId:input.customerId,orderId:id,orderNo:doc.docNo,date:input.date,amount:-credit,type:'sales_return',description:'Khách trả hàng '+doc.docNo});
  return doc;
}

// Form nhập phiếu trả. c: {getState, commit, render, toast, id, now, enhanceSelect}; byInvoice: mở form trả theo hoá đơn.
export function openFreeReturn(c,byInvoice){
  if(c.readonly)return;
  const s=c.getState(),m=modal('Khách trả hàng');m.root.querySelector('.commerce-dialog')?.classList.add('free-return-dialog');
  const products=s.products.filter(p=>!p.discontinued),returnId=c.id('return');let attempt=null;
  const row=()=>`<tr data-ret-row><td><select data-ret-product><option value="">Chọn mã hàng</option>${products.map(p=>`<option value="${esc(p.id)}">${esc(p.code)} · ${esc(p.name)}</option>`).join('')}</select></td>
    <td><input data-ret-qty type="number" min="0.001" step="any" value="1"></td><td><input data-ret-price inputmode="numeric" data-money value=""></td><td class="money" data-ret-amount>0</td><td><input data-ret-note maxlength="120" placeholder="Ghi chú dòng"></td>
    <td><button type="button" class="btn mini outline" data-ret-rm aria-label="Bỏ dòng">×</button></td></tr>`;
  m.body.innerHTML=`<form><div class="form-grid"><label>Khách hàng<select name="customerId" data-ret-customer><option value="">Chọn khách hàng</option>${s.customers.map(x=>`<option value="${esc(x.id)}">${esc(x.code?x.code+' · ':'')}${esc(x.name)}</option>`).join('')}</select></label>
    ${timeField(undefined,'Thời gian trả')}<label>Lý do trả<input name="reason" required placeholder="VD: hàng lỗi, giao nhầm…"></label><label>Ghi chú<input name="note"></label></div>
    <div class="commerce-table"><table class="data-table free-return-table"><thead><tr><th>Mã hàng</th><th class="money">Số lượng</th><th class="money">Đơn giá (₫)</th><th class="money">Thành tiền</th><th>Ghi chú</th><th></th></tr></thead><tbody data-ret-rows>${row()}</tbody>
    <tfoot><tr><td><button type="button" class="btn outline" data-ret-add>＋ Thêm dòng</button></td><td colspan="2" class="muted">Đơn giá mặc định: giá bán gần nhất cho khách này (sửa được)</td><td class="money"><b data-ret-total>0 ₫</b></td><td></td><td></td></tr></tfoot></table></div>
    <p class="muted" data-ret-debt></p><p>Nhận hàng vào kho (pallet mới) và giảm công nợ khách đúng tổng tiền; không tự chi hoàn tiền.${byInvoice?' <button type="button" class="link-btn" data-ret-invoice>Trả theo hoá đơn →</button>':''}</p>
    <p class="cloud-error" data-error role="alert"></p><div class="modal-actions"><button type="button" class="btn outline" data-close>Đóng</button><button class="btn primary" type="submit">Lưu phiếu trả</button></div></form>`;
  const form=m.body.querySelector('form'),body=form.querySelector('[data-ret-rows]'),cust=form.elements.customerId;
  const rows=()=>[...body.querySelectorAll('[data-ret-row]')];
  const price=r=>{const p=r.querySelector('[data-ret-product]').value,el=r.querySelector('[data-ret-price]');if(!p||el.dataset.touched)return;el.value=moneyValue(cust.value?lastPrice(c.getState(),cust.value,p):Number(c.getState().products.find(x=>x.id===p)?.defaultPrice||0))};
  const total=()=>{let t=0;for(const r of rows()){const a=Math.round(Number(r.querySelector('[data-ret-qty]').value||0)*(parseMoney(r.querySelector('[data-ret-price]').value)||0));r.querySelector('[data-ret-amount]').textContent=fmt(a);t+=a}
    form.querySelector('[data-ret-total]').textContent=fmt(t)+' ₫';
    form.querySelector('[data-ret-debt]').textContent=cust.value?`Nợ hiện tại ở kho này: ${fmt(debtBalance(c.getState(),cust.value))} ₫ · sau khi trả: ${fmt(debtBalance(c.getState(),cust.value)-t)} ₫`:''};
  const wire=r=>{const sel=r.querySelector('[data-ret-product]');sel.onchange=()=>{price(r);total()};r.querySelector('[data-ret-price]').addEventListener('input',e=>{e.target.dataset.touched='1'});c.enhanceSelect?.(sel,'product')};
  rows().forEach(wire);
  c.enhanceSelect?.(cust,'customer');
  cust.addEventListener('change',()=>{rows().forEach(price);total()});
  form.querySelector('[data-ret-add]').onclick=()=>{body.insertAdjacentHTML('beforeend',row());wire(rows().at(-1));total()};
  body.onclick=e=>{const b=e.target.closest('[data-ret-rm]');if(!b||rows().length===1)return;b.closest('tr').remove();total()};
  body.oninput=total;m.body.querySelector('[data-close]').onclick=m.close;
  form.querySelector('[data-ret-invoice]')?.addEventListener('click',()=>{m.close();byInvoice()});
  form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('[type="submit"]');if(b.disabled)return;b.disabled=true;
    try{
      if(!attempt){const v=Object.fromEntries(new FormData(form)),next=structuredClone(c.getState());
        const {date,at}=readTime(v.at);postFreeReturn(next,{customerId:cust.value,date,at,reason:v.reason,note:v.note,lines:rows().map(r=>({productId:r.querySelector('[data-ret-product]').value,qty:Number(r.querySelector('[data-ret-qty]').value),price:parseMoney(r.querySelector('[data-ret-price]').value,{empty:NaN}),note:r.querySelector('[data-ret-note]').value.trim()}))},returnId);attempt=next}
      await c.commit(attempt);m.close();c.render();c.toast('Đã nhận hàng trả và giảm công nợ');
    }catch(err){attempt=null;form.querySelector('[data-error]').textContent=err.message}finally{b.disabled=false}};
}
