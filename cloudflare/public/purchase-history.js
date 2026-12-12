// Lịch sử phiếu nhập (nút "Lịch sử chứng từ" ở trang Nhập hàng): cửa sổ popup, lọc nhanh theo ngày,
// tìm số phiếu / nhà cung cấp; bấm số phiếu mở chi tiết (sửa / huỷ như ở trang Chứng từ). Chỉ đọc.
import {modal} from './compact-ui.js';
import {esc,docTime} from './workspace-redesign.js';
import {isPurchase,purchaseTotals,statusText} from './purchase-doc.js';
import {QUICK,quickRange} from './report-page.js';
import {sumRow} from './table-tools.js';

const NF=new Intl.NumberFormat('vi-VN'),fmt=n=>NF.format(Math.round(Number(n||0)));
const fold=s=>String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/đ/gi,'d').toLowerCase();
function range(key,today){const r=quickRange(key,today);if(r.kind==='month'){const [y,m]=r.value.split('-').map(Number),last=new Date(Date.UTC(y,m,0)).getUTCDate();return {from:r.value+'-01',to:r.value+'-'+String(last).padStart(2,'0')}}const [from,to]=r.value.split('|');return {from,to}}

// c: {getState, now, openDoc(id)}
export function openPurchaseHistory(c){
  const today=c.now(),m=modal('Lịch sử phiếu nhập');m.root.querySelector('.commerce-dialog')?.classList.add('purchase-history-dialog');
  const ui={quick:'month',...range('month',today),q:''};
  const draw=()=>{
    const key=fold(ui.q.trim()),stamp=d=>String(d.date)+String(d.soldAt||d.createdAt||'');
    const rows=(c.getState().inventoryDocs||[]).filter(d=>isPurchase(d)&&(!ui.from||d.date>=ui.from)&&(!ui.to||d.date<=ui.to)&&(!key||fold(d.docNo).includes(key)||fold(d.supplier).includes(key)||fold(d.supplierCode).includes(key))).sort((a,b)=>stamp(b).localeCompare(stamp(a)));
    m.body.innerHTML=`<div class="rp-quick ph-quick">${QUICK.map(([k,t])=>`<button type="button" data-ph-quick="${k}" class="${ui.quick===k?'on':''}">${t}</button>`).join('')}</div>
      <div class="filters"><label>Từ ngày<input type="date" data-ph="from" value="${esc(ui.from)}"></label><label>Đến ngày<input type="date" data-ph="to" value="${esc(ui.to)}"></label>
      <input data-ph="q" placeholder="Tìm số phiếu hoặc nhà cung cấp" value="${esc(ui.q)}"><button type="button" class="btn primary" data-ph-view>Xem</button></div>
      <p class="muted">${fmt(rows.length)} phiếu nhập · bấm số phiếu để xem / sửa</p>
      <div class="commerce-table"><table class="data-table" data-tt="purchase-history"><thead>${sumRow([null,null,null,null,'qty','money',null])}<tr><th>Thời gian</th><th>Số phiếu</th><th>Nhà cung cấp</th><th class="money">Số mặt hàng</th><th class="money" data-sum="qty">Tổng SL</th><th class="money" data-sum="money">Tổng tiền</th><th>Trạng thái</th></tr></thead>
      <tbody>${rows.map(d=>{const t=purchaseTotals(d);return `<tr class="${d.status==='cancelled'?'is-cancelled':''}"><td>${esc(docTime(d))}</td><td><button type="button" class="link-btn" data-ph-doc="${esc(d.id)}">${esc(d.docNo||'')}</button></td><td>${esc(d.supplier||'—')}</td><td class="money">${fmt(t.items)}</td><td class="money">${fmt(t.qty)}</td><td class="money">${fmt(t.total)}</td><td>${esc(statusText(d))}</td></tr>`}).join('')||'<tr><td colspan="7">Không có phiếu nhập trong khoảng này.</td></tr>'}</tbody></table></div>`;
    const val=k=>m.body.querySelector(`[data-ph="${k}"]`);
    const apply=()=>{Object.assign(ui,{from:val('from').value,to:val('to').value,q:val('q').value,quick:'custom'});draw()};
    m.body.querySelector('[data-ph-view]').onclick=apply;val('q').onkeydown=e=>{if(e.key==='Enter')apply()};
    m.body.querySelectorAll('[data-ph-quick]').forEach(b=>b.onclick=()=>{const k=b.dataset.phQuick;ui.quick=k;if(k!=='custom')Object.assign(ui,range(k,today));draw()});
    m.body.querySelectorAll('[data-ph-doc]').forEach(b=>b.onclick=()=>c.openDoc(b.dataset.phDoc));
  };
  // Sửa / huỷ phiếu xong app vẽ lại: cập nhật bảng.
  m.root.classList.add('ph-host');m.root.__phRedraw=()=>{if(m.root.isConnected)draw()};
  draw();
}
