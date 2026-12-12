// Kết chuyển công nợ giữa hai khách (trang Khách hàng): giảm nợ khách A, tăng nợ khách B cùng số tiền,
// một cặp phiếu số KC… ở sổ chung (như phiếu thu / điều chỉnh công nợ khách). Không cần admin duyệt.
import {modal} from './compact-ui.js';
import {esc} from './workspace-redesign.js';
import {postDebtTransfer,moneyInput} from './commerce-actions.js';
import {commonSpaceId,prepareCommon,ensureCustomer,sharedCustomers} from './common-book.js';
import {debtChanged} from './all-spaces.js';
import {timeField,readTime} from './debt-adjust-edit.js';
import {khoField,tagNew} from './kho-tag.js';

const fmt=n=>new Intl.NumberFormat('vi-VN').format(Math.round(Number(n||0)));

export async function openDebtTransfer(c){
  if(c.readonly)return;
  const m=modal('Kết chuyển công nợ');m.body.innerHTML='<p>Đang tải danh sách khách…</p>';
  let spaces;try{spaces=await c.loadAllSpaces()}catch(e){m.body.innerHTML=`<p class="cloud-error">Không tải được số liệu các kho: ${esc(e.message)}</p>`;return}
  const list=sharedCustomers(spaces).sort((a,b)=>String(a.name).localeCompare(String(b.name),'vi')),debtOf=new Map(list.map(x=>[x.key,x.debt]));
  const options=`<option value="">Chọn khách hàng</option>${list.map(x=>`<option value="${esc(x.key)}">${esc(x.code?x.code+' · ':'')}${esc(x.name)} — nợ ${fmt(x.debt)} ₫</option>`).join('')}`;
  m.body.innerHTML=`<form><p class="muted">Chuyển một phần (hoặc toàn bộ) công nợ của khách này sang khách khác. Lưu một cặp phiếu số <b>KC…</b>: khách chuyển đi giảm nợ, khách nhận tăng nợ cùng số tiền; sổ công nợ hai khách ghi "Kết chuyển công nợ từ … sang …". Không cần admin duyệt.</p>
    <div class="form-grid">${timeField()}${khoField()}
    <label>Khách giảm nợ (chuyển đi)<select name="from" required>${options}</select><small data-debt="from"></small></label>
    <label>Khách tăng nợ (nhận)<select name="to" required>${options}</select><small data-debt="to"></small></label>
    <label>Số tiền kết chuyển (₫)<input name="amount" inputmode="numeric" data-money placeholder="Ví dụ: 5.000.000" required></label>
    <label>Ghi chú<input name="note" placeholder="Có thể bỏ trống"></label></div>
    <p class="cloud-error" data-error role="alert"></p><div class="modal-actions"><button type="button" class="btn outline" data-close>Huỷ</button><button class="btn primary" type="submit">Lưu phiếu kết chuyển</button></div></form>`;
  const form=m.body.querySelector('form');
  form.querySelectorAll('select[name="from"],select[name="to"]').forEach(s=>{c.enhanceSelect?.(s,'customer');s.addEventListener('change',()=>{const n=form.querySelector(`[data-debt="${s.name}"]`);n.textContent=s.value?`Nợ hiện tại (mọi kho): ${fmt(debtOf.get(s.value))} ₫`:''})});
  m.body.querySelector('[data-close]').onclick=m.close;
  form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('[type="submit"]');if(b.disabled)return;b.disabled=true;
    try{
      const v=Object.fromEntries(new FormData(form));if(!v.from||!v.to)throw Error('Chọn khách giảm nợ và khách tăng nợ.');if(v.from===v.to)throw Error('Hai khách phải khác nhau.');
      const amount=moneyInput(v.amount),{date,at}=readTime(v.at);let made;
      await c.updateSpace(commonSpaceId(spaces,c),next=>tagNew(next,v.kho,()=>{prepareCommon(next);const a=ensureCustomer(next,v.from,spaces),bb=ensureCustomer(next,v.to,spaces);made=postDebtTransfer(next,{fromId:a.id,toId:bb.id,date,at,amount,note:v.note},c.id)}));
      debtChanged();m.close();c.render?.();c.toast?.(`Đã lưu ${made?.[0]?.docNo||'phiếu kết chuyển'}: ${fmt(amount)} ₫`);
    }catch(err){form.querySelector('[data-error]').textContent=err.message}finally{b.disabled=false}};
}
