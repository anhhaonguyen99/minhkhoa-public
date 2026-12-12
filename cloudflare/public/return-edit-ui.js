// Dialogs: "Sửa phiếu trả" and "Xoá phiếu trả" for posted returns.
import {modal} from './compact-ui.js';
import {esc} from './workspace-redesign.js';
import {editReturn,deleteReturn,isReturnDoc} from './return-edit.js';
import {moneyInput} from './commerce-actions.js';
import {timeField,readTime,vnLocal} from './debt-adjust-edit.js';

// Giờ của phiếu (giờ VN) cho ô Thời gian; phiếu cũ không có giờ cùng ngày thì lấy 08:00.
const atOf=d=>{const t=Date.parse(d.soldAt||d.createdAt||'');return !Number.isNaN(t)&&vnLocal(t).slice(0,10)===d.date?vnLocal(t):d.date+'T08:00'};
const NF_VN=new Intl.NumberFormat('vi-VN'),fmt=n=>NF_VN.format(Math.round(Number(n||0)));

// Sửa phiếu trả: khách (phiếu không trả theo hoá đơn), ngày, ghi chú, số lượng và đơn giá từng dòng.
// Giảm công nợ = Σ SL × đơn giá (tự tính lại, vẫn sửa tay được).
export function openReturnEdit(docId,c){
  if(c.readonly)return;
  const s=c.getState(),doc=s.inventoryDocs.find(d=>d.id===docId);if(!isReturnDoc(doc))return c.toast('Không tìm thấy phiếu trả hàng.');
  const m=modal('Sửa phiếu trả '+doc.docNo),customer=s.customers.find(x=>x.id===doc.customerId),linked=!!doc.returnOrderId,canCustomer=!linked&&!(Number(doc.refunded||0)>0);
  const totalQty=doc.lines.reduce((n,l)=>n+Number(l.qty||0),0);
  const priceOf=l=>Number.isFinite(Number(l.unitPrice))?Number(l.unitPrice):Number.isFinite(Number(l.creditAmount))&&Number(l.qty)?Number(l.creditAmount)/Number(l.qty):totalQty?Number(doc.creditAmount||0)/totalQty:0;
  m.body.innerHTML=`<form class="return-edit"><p class="muted">${linked?'Trả theo hoá đơn '+esc(doc.returnOrderNo||'')+' (khách theo hoá đơn)':doc.refInvoice?'HĐ gốc '+esc(doc.refInvoice):'Phiếu trả không theo hoá đơn'}</p>
  <div class="form-grid"><label>Khách hàng${canCustomer?`<select name="customerId" data-ret-customer>${s.customers.map(x=>`<option value="${esc(x.id)}" ${x.id===doc.customerId?'selected':''}>${esc(x.code?x.code+' · ':'')}${esc(x.name)}</option>`).join('')}</select>`:`<input value="${esc(customer?.name||'')}" disabled>`}</label>
  ${timeField(atOf(doc),'Thời gian trả')}
  <label>Giảm công nợ (₫)<input name="credit" inputmode="numeric" data-money value="${fmt(doc.creditAmount)}" data-credit></label>
  ${linked?`<label>Lý do trả<input name="returnReason" value="${esc(doc.returnReason||'')}"></label>`:''}
  <label>Ghi chú<input name="note" value="${esc(doc.note||'')}"></label></div>
  <table class="data-table"><thead><tr><th>Mã hàng</th><th>Pallet</th><th class="money">SL trả</th><th class="money">Đơn giá (₫)</th><th class="money">Thành tiền</th><th>Ghi chú</th></tr></thead><tbody>${doc.lines.map(l=>{const p=s.products.find(p=>p.id===l.productId);return `<tr><td>${esc(p?.code||'')} · ${esc(l.label||p?.printName||p?.name||'')}</td><td>${esc(l.palletCode||'—')}</td><td class="money"><input type="number" min="0" step="any" data-qty="${esc(l.id)}" value="${Number(l.qty)}"> ${esc(p?.unit||'')}</td><td class="money"><input inputmode="numeric" data-money data-price="${esc(l.id)}" value="${fmt(priceOf(l))}"></td><td class="money" data-amount="${esc(l.id)}">${fmt(Number(l.qty)*priceOf(l))}</td><td><input data-note="${esc(l.id)}" value="${esc(l.note||'')}" maxlength="120" placeholder="Ghi chú dòng"></td></tr>`}).join('')}</tbody></table>
  <p class="muted">Đặt số lượng 0 để bỏ dòng. Đổi số lượng hoặc đơn giá thì giảm công nợ tính lại = Σ SL × đơn giá (có thể sửa tay). Tồn kho và công nợ khách cập nhật theo phiếu mới${canCustomer?'; đổi khách thì nợ chuyển từ khách cũ sang khách mới':''}.</p>
  <p class="cloud-error" data-error role="alert"></p>
  <div class="modal-actions"><button type="button" class="btn outline" data-close>Đóng</button><button class="btn primary">Lưu phiếu trả</button></div></form>`;
  const form=m.body.querySelector('form'),credit=form.querySelector('[data-credit]');let creditTouched=false,priceTouched=false;
  credit.oninput=()=>{creditTouched=true};
  const num=v=>{try{return moneyInput(String(v||'0'))??0}catch{return NaN}};
  const qtys=()=>Object.fromEntries([...form.querySelectorAll('[data-qty]')].map(i=>[i.dataset.qty,Number(i.value)]));
  const prices=()=>Object.fromEntries([...form.querySelectorAll('[data-price]')].map(i=>[i.dataset.price,num(i.value)]));
  const recalc=()=>{const q=qtys(),p=prices();let t=0;for(const l of doc.lines){const a=Math.round((q[l.id]||0)*(p[l.id]||0));t+=a;form.querySelector(`[data-amount="${CSS.escape(l.id)}"]`).textContent=fmt(a)}if(!creditTouched)credit.value=fmt(t)};
  form.querySelectorAll('[data-qty]').forEach(i=>i.addEventListener('input',recalc));
  form.querySelectorAll('[data-price]').forEach(i=>i.addEventListener('input',()=>{priceTouched=true;recalc()}));
  const cs=form.querySelector('[data-ret-customer]');if(cs)c.enhanceSelect?.(cs,'customer');
  m.body.querySelector('[data-close]').onclick=m.close;
  form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('.btn.primary');if(b.disabled)return;b.disabled=true;
    try{const v=Object.fromEntries(new FormData(form)),p=prices(),{date,at}=readTime(v.at),sameAt=v.at===atOf(doc);
      if(Object.values(p).some(x=>!Number.isFinite(x)||x<0))throw Error('Đơn giá không hợp lệ.');
      const changedPrice=priceTouched||doc.lines.some(l=>Math.abs(p[l.id]-priceOf(l))>0.5);
      const next=editReturn(structuredClone(c.getState()),docId,{customerId:canCustomer?v.customerId:undefined,date,...(sameAt?{}:{at}),note:v.note,returnReason:v.returnReason,credit:moneyInput(String(v.credit||'0'))??0,qty:qtys(),notes:Object.fromEntries([...form.querySelectorAll('[data-note]')].map(i=>[i.dataset.note,i.value])),...(changedPrice||doc.lines.some(l=>l.unitPrice===undefined)?{price:p}:{})},{by:c.username||''});
      await c.commit(next);m.close();c.render();c.toast('Đã sửa phiếu trả '+doc.docNo)}
    catch(err){form.querySelector('[data-error]').textContent=err.message}finally{b.disabled=false}};
}

export async function openReturnDelete(docId,c){
  if(c.readonly)return;
  const s=c.getState(),doc=s.inventoryDocs.find(d=>d.id===docId);if(!isReturnDoc(doc))return c.toast('Không tìm thấy phiếu trả hàng.');
  const customer=s.customers.find(x=>x.id===doc.customerId)?.name||'';
  const reason=(prompt(`Xoá phiếu trả ${doc.docNo} · ${customer} · giảm nợ ${fmt(doc.creditAmount)} ₫?\n\nHàng nhập lại kho sẽ bị bỏ và công nợ khách tăng lại ${fmt(doc.creditAmount)} ₫. Không hoàn tác được.\nGhi lý do xoá:`)||'').trim();
  if(!reason)return c.toast('Chưa xoá: cần ghi lý do.');
  try{const next=deleteReturn(structuredClone(c.getState()),docId,{reason,by:c.username||''});await c.commit(next);c.render();c.toast('Đã xoá phiếu trả '+doc.docNo)}
  catch(e){c.toast(e.message)}
}
