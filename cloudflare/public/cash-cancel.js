// Huỷ / xoá phiếu thu, phiếu chi (PT…, PC…).
//  - Huỷ (kế toán và admin): huỷ ghi sổ. Phiếu và số phiếu vẫn còn, trạng thái "Đã huỷ" kèm lý do;
//    tiền quỹ (cashEntries) và công nợ khách (ledger) của phiếu bị gỡ, nợ NCC không tính phiếu nữa.
//  - Xoá (chỉ admin): gỡ ghi sổ và xoá hẳn phiếu khỏi sổ, số phiếu không còn (không cấp lại cho phiếu
//    mới). Bản sao phiếu, lý do, người xoá lưu ở deletedDocs (nhật ký thao tác đọc lý do ở đó).
// Phiếu thu lập trên hoá đơn bán (saleOrderId) thuộc về hoá đơn: sửa / xoá qua hoá đơn.
// Ghi thẳng vào kho chứa phiếu qua updateSpace, nên làm được cả từ popup công nợ gộp.
import {modal} from './compact-ui.js';
import {esc} from './workspace-redesign.js';
import {debtChanged} from './all-spaces.js';
import {openCashForm} from './common-cash.js';

const fmt=n=>new Intl.NumberFormat('vi-VN').format(Math.round(Number(n||0)));
const dmy=d=>String(d).slice(8,10)+'/'+String(d).slice(5,7)+'/'+String(d).slice(0,4);
export const isCancelled=v=>v?.status==='cancelled';
export const isAdminUser=c=>!c?.readonly&&(c?.baseRole||c?.role)==='admin';
const label=v=>v.kind==='receipt'?'phiếu thu':'phiếu chi';

function target(s,id,{allowCancelled=false}={}){
  const v=(s.cashVouchers||[]).find(x=>x.id===id);
  if(!v)throw Error('Không tìm thấy phiếu (có thể đã bị xoá ở nơi khác).');
  if(v.saleOrderId)throw Error(`Phiếu ${v.no} là tiền thu trên hoá đơn ${v.saleOrderNo||''}: sửa hoặc xoá qua hoá đơn đó.`);
  const through=s.periodClose?.through;
  if(through&&v.date<=through)throw Error(`Sổ đã chốt đến ${dmy(through)}: không huỷ / xoá phiếu trong kỳ đó.`);
  if(!allowCancelled&&isCancelled(v))throw Error(`Phiếu ${v.no} đã huỷ rồi.`);
  if(!isCancelled(v))for(const a of [v.accountId,v.counterAccountId].filter(Boolean)){
    const acc=(s.cashAccounts||[]).find(x=>x.id===a);
    if(acc?.closed)throw Error(`Tài khoản ${acc.name} đã đóng. Mở lại tài khoản trong Sổ quỹ trước khi huỷ / xoá phiếu.`);
  }
  return v;
}
const unpost=(s,id)=>{s.cashEntries=(s.cashEntries||[]).filter(e=>e.voucherId!==id);s.ledger=(s.ledger||[]).filter(l=>l.orderId!==id)};
// Phiếu chuyển quỹ đi theo cặp (thu ở quỹ nhận ↔ chi ở quỹ chuyển): huỷ / xoá một phiếu là huỷ / xoá cả hai.
const pairOf=(s,v)=>v.pairId?(s.cashVouchers||[]).find(x=>x.id===v.pairId&&x.pairId===v.id):null;

export function cancelVoucher(s,id,{reason,by='',at=new Date().toISOString()}){
  const v=target(s,id);
  if(!String(reason||'').trim())throw Error('Cần ghi lý do huỷ.');
  const p=pairOf(s,v);
  for(const x of [v,p].filter(Boolean)){unpost(s,x.id);Object.assign(x,{status:'cancelled',cancelReason:String(reason).trim()+(x===p?` (theo phiếu ${v.no})`:''),cancelledAt:at,...(by?{cancelledBy:by}:{})})}
  return v;
}
export function deleteVoucher(s,id,{reason,by='',at=new Date().toISOString()}){
  const v=target(s,id,{allowCancelled:true});
  if(!String(reason||'').trim())throw Error('Cần ghi lý do xoá.');
  const p=pairOf(s,v);
  for(const x of [v,p].filter(Boolean)){unpost(s,x.id);
    s.cashVouchers=s.cashVouchers.filter(y=>y.id!==x.id);
    s.deletedDocs=[...(s.deletedDocs||[]),{id:'deleted-'+x.id,kind:'cash_voucher',docNo:x.no,date:x.date,customerId:x.customerId||'',total:Number(x.amount||0),reason:String(reason).trim()+(x===p?` (theo phiếu ${v.no})`:''),by,at,data:structuredClone(x)}]}
  return v;
}

// Hộp thoại hỏi lý do rồi ghi. mode: 'cancel' | 'delete'.
export function openCashAction(c,spaceId,v,mode,done){
  const del=mode==='delete',m=modal(`${del?'Xoá':'Huỷ'} ${label(v)} · ${v.no}`);
  const what=`${label(v)} <b>${esc(v.no)}</b> ngày ${dmy(v.date)}, số tiền <b>${fmt(v.amount)} ₫</b>${v.pairId?' cùng phiếu chuyển quỹ đối ứng ở quỹ kia':''}`;
  const note=del?`Xoá hẳn ${what}${isCancelled(v)?' (đã huỷ)':''}. Phiếu và số phiếu không còn trong sổ (số này không cấp lại cho phiếu mới); tiền quỹ${v.reason==='customer'?', công nợ khách':v.reason==='supplier'?', nợ nhà cung cấp':''} tính lại như chưa có phiếu. Bản sao phiếu và lý do được lưu trong nhật ký. Không hoàn tác được.`
    :`Huỷ ghi sổ ${what}. Phiếu vẫn còn với trạng thái <b>Đã huỷ</b> và giữ số phiếu; tiền quỹ${v.reason==='customer'?', công nợ khách':v.reason==='supplier'?', nợ nhà cung cấp':''} tính lại như chưa có phiếu.`;
  m.body.innerHTML=`<form><p>${note}</p><label>Lý do ${del?'xoá':'huỷ'}<input name="reason" required placeholder="VD: lập nhầm, trùng phiếu…"></label>
    <p class="cloud-error" data-error role="alert"></p><div class="modal-actions"><button type="button" class="btn outline" data-close>Không ${del?'xoá':'huỷ'}</button><button class="btn primary danger-btn" type="submit">${del?'Xoá phiếu':'Huỷ phiếu'}</button></div></form>`;
  const form=m.body.querySelector('form');m.body.querySelector('[data-close]').onclick=m.close;
  form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('[type="submit"]');if(b.disabled)return;b.disabled=true;
    try{const reason=new FormData(form).get('reason'),who={reason,by:c.username||''};
      await c.updateSpace(spaceId,next=>del?deleteVoucher(next,v.id,who):cancelVoucher(next,v.id,who));
      debtChanged();m.close();c.render?.();c.toast?.(`Đã ${del?'xoá':'huỷ'} ${label(v)} ${v.no}`);done?.();
    }catch(err){form.querySelector('[data-error]').textContent=err.message}finally{b.disabled=false}};
}

// Hành động cho popup chứng từ (document-view.js) và các bảng phiếu: phiếu nằm ở kho spaceId.
export function cashActions(c,spaceId,done){
  if(c?.readonly||!c?.updateSpace||!spaceId)return {};
  return {editCash:v=>openCashForm(c,{spaceId,existing:v,done}),cancelCash:v=>openCashAction(c,spaceId,v,'cancel',done),...(isAdminUser(c)?{deleteCash:v=>openCashAction(c,spaceId,v,'delete',done)}:{})};
}
