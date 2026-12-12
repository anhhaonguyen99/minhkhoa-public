// TẠM THỜI (sẽ hoàn tác): "Khách hàng thanh toán" nhập nhiều dòng một lần. Mỗi dòng (thời gian,
// kho, số tiền, quỹ, diễn giải) thành một phiếu thu riêng ở sổ chung; tất cả ghi trong một lần lưu,
// lỗi một dòng thì không dòng nào được ghi. Gỡ: bỏ dòng gọi openMultiPayment trong debt-consolidated.js
// (hoặc revert commit này) là về form một dòng như cũ.
import {modal} from './compact-ui.js';
import {esc} from './workspace-redesign.js';
import {postVoucher} from './cashbook.js';
import {commonAccounts,prepareCommon,ensureCustomer,totalCustomerDebt,commonSpaceId} from './common-book.js';
import {debtChanged} from './all-spaces.js';
import {vnLocal,readTime} from './debt-adjust-edit.js';
import {moneyInput} from './commerce-actions.js';
import {KHO_IDS,KHO_LABEL,DEFAULT_KHO,cleanKho,COMMON} from './kho-tag.js';

const fmt=n=>new Intl.NumberFormat('vi-VN').format(Math.round(Number(n||0)));

export function openMultiPayment(key,c,spaces,done){
  return openMultiVoucher(c,spaces,done,{title:'Khách hàng thanh toán',total:totalCustomerDebt(spaces,key),word:'thu',accountLabel:'Quỹ nhận tiền',reason:'Khách hàng thanh toán',
    intro:'trừ vào nợ của khách',post:(next,l)=>{const cu=ensureCustomer(next,key,spaces);return postVoucher(next,{kind:'receipt',date:l.date,accountId:l.accountId,reason:'customer',customerId:cu.id,amount:l.amount,note:l.reason},c.id)}});
}
// Thanh toán cho nhà cung cấp: cùng mẫu nhiều dòng, mỗi dòng một phiếu chi ở sổ chung.
export function openSupplierPayment(name,total,c,spaces,done){
  return openMultiVoucher(c,spaces,done,{title:'Thanh toán cho '+name,total,word:'chi',accountLabel:'Quỹ chi tiền',reason:'Thanh toán '+name,
    intro:'trừ vào nợ phải trả nhà cung cấp',post:(next,l)=>postVoucher(next,{kind:'payment',date:l.date,accountId:l.accountId,reason:'supplier',party:name,amount:l.amount,note:l.reason},c.id)});
}
function openMultiVoucher(c,spaces,done,o){
  if(c.readonly)return;
  const target=commonSpaceId(spaces,c),total=o.total,accounts=commonAccounts(spaces,c);
  const m=modal(o.title);m.root.querySelector('.commerce-dialog')?.classList.add('multi-pay-dialog');
  const row=(v={})=>`<tr data-pay-row>
    <td><input name="at" type="datetime-local" value="${esc(v.at||vnLocal())}" required></td>
    <td><select name="kho">${KHO_IDS.map(k=>`<option value="${k}" ${k===(v.kho||DEFAULT_KHO)?'selected':''}>${esc(KHO_LABEL[k])}</option>`).join('')}</select></td>
    <td><input name="amount" inputmode="numeric" data-money placeholder="Ví dụ: 600.000" value="${esc(v.amount||'')}"></td>
    <td><select name="accountId">${accounts.map(a=>`<option value="${esc(a.id)}" ${a.id===v.accountId?'selected':''}>${esc(a.name)}</option>`).join('')}</select></td>
    <td><input name="reason" value="${esc(v.reason??o.reason)}"></td>
    <td><button type="button" class="btn mini outline" data-pay-rm aria-label="Bỏ dòng">×</button></td></tr>`;
  m.body.innerHTML=`<form><p class="muted">Tổng nợ hiện tại (mọi kho): <b>${fmt(total)} ₫</b>. Mỗi dòng thành một phiếu ${o.word} riêng ở sổ chung, ${o.intro} và tính vào kho chọn ở dòng đó.</p>
    <div class="commerce-table"><table class="data-table multi-pay-table"><thead><tr><th>Thời gian</th><th>Ghi cho kho</th><th class="money">Số tiền (₫)</th><th>${o.accountLabel}</th><th>Lý do / Diễn giải</th><th></th></tr></thead><tbody data-pay-rows>${row()}</tbody>
    <tfoot><tr><td colspan="2"><button type="button" class="btn outline" data-pay-add>＋ Thêm dòng</button></td><td class="money"><b data-pay-sum>0 ₫</b></td><td colspan="3" class="muted" data-pay-count>1 phiếu</td></tr></tfoot></table></div>
    <p class="cloud-error" data-error role="alert"></p><div class="modal-actions"><button type="button" class="btn outline" data-close>Huỷ</button><button class="btn primary" type="submit">Lưu chứng từ</button></div></form>`;
  const form=m.body.querySelector('form'),body=form.querySelector('[data-pay-rows]');
  const rows=()=>[...body.querySelectorAll('[data-pay-row]')];
  const sum=()=>{let s=0,n=0;for(const r of rows()){try{const a=moneyInput(r.querySelector('[name="amount"]').value);if(a>0){s+=a;n++}}catch{}}form.querySelector('[data-pay-sum]').textContent=fmt(s)+' ₫';form.querySelector('[data-pay-count]').textContent=`${n} phiếu`};
  form.querySelector('[data-pay-add]').onclick=()=>{const last=rows().at(-1),v=last?{at:last.querySelector('[name="at"]').value,kho:last.querySelector('[name="kho"]').value,accountId:last.querySelector('[name="accountId"]').value,reason:last.querySelector('[name="reason"]').value}:{};body.insertAdjacentHTML('beforeend',row(v));rows().at(-1).querySelector('[name="amount"]').focus();sum()};
  body.onclick=e=>{const b=e.target.closest('[data-pay-rm]');if(!b)return;if(rows().length===1)return;b.closest('tr').remove();sum()};
  body.oninput=sum;m.body.querySelector('[data-close]').onclick=m.close;
  form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('[type="submit"]');if(b.disabled)return;b.disabled=true;
    try{
      // Đọc và kiểm tra hết các dòng trước khi ghi; dòng để trống số tiền thì bỏ qua.
      const lines=[];rows().forEach((r,i)=>{const q=n=>r.querySelector(`[name="${n}"]`).value;if(!q('amount').trim())return;
        let amount;try{amount=moneyInput(q('amount'))}catch(err){throw Error(`Dòng ${i+1}: ${err.message}`)}if(amount<=0)throw Error(`Dòng ${i+1}: số tiền phải lớn hơn 0.`);
        let t;try{t=readTime(q('at'))}catch(err){throw Error(`Dòng ${i+1}: ${err.message}`)}
        lines.push({...t,amount,kho:cleanKho(q('kho')),accountId:q('accountId'),reason:q('reason').trim()||o.reason})});
      if(!lines.length)throw Error('Nhập số tiền ít nhất một dòng.');
      await c.updateSpace(target,next=>{
        prepareCommon(next);
        for(const l of lines){const v=o.post(next,l);v.soldAt=l.at;v.kho=l.kho}
      });
      debtChanged();m.close();c.render();c.toast(`Đã lưu ${lines.length} phiếu ${o.word}, tổng ${fmt(lines.reduce((n,l)=>n+l.amount,0))} ₫`);done?.();
    }catch(err){form.querySelector('[data-error]').textContent=err.message}finally{b.disabled=false}};
}
