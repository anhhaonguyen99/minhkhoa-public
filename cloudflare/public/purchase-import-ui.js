// "Nhập phiếu nhập cũ (Excel)": file KiotViet "Danh sách chi tiết nhập hàng" → phiếu nhập mua
// trong từng kho (xem trước, chọn ngày bắt đầu ghi sổ, nhập, xoá lần nhập). Và xuất Excel
// phiếu nhập theo đúng mẫu đó.
import {modal} from './compact-ui.js';
import {esc} from './workspace-redesign.js';
import {parsePurchaseFile,planPurchases,applyPurchases,undoPurchases,exportRows,SPACE_LABEL} from './purchase-doc.js';

const NF_VN=new Intl.NumberFormat('vi-VN'),fmt=n=>NF_VN.format(Math.round(Number(n||0)));
const dmy=d=>d?d.slice(8,10)+'/'+d.slice(5,7)+'/'+d.slice(0,4):'';
const uuid=()=>globalThis.crypto?.randomUUID?.()||'10000000-1000-4000-8000-100000000000'.replace(/[018]/g,c=>(c^(crypto.getRandomValues(new Uint8Array(1))[0]&15)>>c/4).toString(16));

export async function openPurchaseImport(file,c){
  const m=modal('Nhập phiếu nhập hàng cũ · '+file.name);m.root.querySelector('.commerce-dialog').classList.add('import-dialog','purchase-import');
  m.body.innerHTML='<p>Đang đọc file…</p>';
  let parsed,states;
  try{
    if(!window.XLSX)throw Error('Chưa tải được bộ đọc Excel. Kiểm tra mạng rồi thử lại.');
    const wb=window.XLSX.read(await file.arrayBuffer(),{type:'array',cellDates:true});
    parsed=parsePurchaseFile(window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{header:1,raw:true,defval:null}));
    if(!parsed.docs.length)throw Error('File không có phiếu nhập hàng nào.');
    states=Object.fromEntries((await c.loadAllSpaces()).filter(s=>['giay','nep','khac'].includes(s.id)).map(s=>[s.id,s.data]));
  }catch(e){m.body.innerHTML=`<p class="cloud-error">${esc(e.message)}</p>`;return}
  // Mặc định nhập hết vào kho đang mở; chọn "Tự chia theo mã hàng" khi file gộp nhiều kho.
  let from=parsed.from,plan,only=['giay','nep','khac'].includes(c.scope)?c.scope:'';
  const draw=()=>{
    plan=planPurchases(states,parsed,{from,only});
    const parts=Object.values(plan.parts).filter(p=>p.docs.length),total=parts.reduce((n,p)=>n+p.docs.length,0);
    const newProd=parts.flatMap(p=>p.products.filter(x=>!x.existingId).map(x=>({...x,space:p.space}))),sk=plan.skipped;
    const lines=parsed.docs.reduce((n,d)=>n+d.lines.length,0),priced=parsed.docs.reduce((n,d)=>n+d.lines.filter(l=>l.price>0).length,0);
    m.body.innerHTML=`<div class="import-cards"><div><span>Phiếu nhập trong file</span><strong>${fmt(parsed.docs.length)}</strong></div><div><span>Thời gian</span><strong>${dmy(parsed.from)} → ${dmy(parsed.to)}</strong></div><div><span>Dòng hàng</span><strong>${fmt(lines)}</strong></div><div><span>Tổng tiền hàng</span><strong>${fmt(parsed.total)} ₫</strong></div></div>
    <p class="period-intro">Mỗi phiếu nhập: <b>tăng tồn kho</b> (mỗi dòng một lô mới theo ngày nhập), giữ nguyên <b>mã nhập hàng, thời gian, nhà cung cấp, ghi chú, giá nhập, giảm giá</b> như file. Phiếu có giá nhập làm tăng <b>công nợ nhà cung cấp</b> đúng thành tiền (${fmt(priced)} / ${fmt(lines)} dòng có giá). Mã hàng chưa có sẽ được tạo mới.</p>
    <label class="post-from">Ghi sổ các phiếu từ ngày <input type="date" data-from value="${from}"></label><label class="post-from">Kho nhận phiếu <select data-only>${['giay','nep','khac'].filter(k=>states[k]).map(k=>`<option value="${k}" ${only===k?'selected':''}>Tất cả vào ${esc(SPACE_LABEL[k])}</option>`).join('')}<option value="" ${only?'':'selected'}>Tự chia theo mã hàng (file gộp nhiều kho)</option></select></label>
    <table class="data-table"><thead><tr><th>Kho</th><th class="money">Phiếu</th><th class="money">Số lượng</th><th class="money">Tiền hàng</th><th class="money">Mã hàng mới</th></tr></thead><tbody>
    ${parts.map(p=>`<tr><td><b>${esc(SPACE_LABEL[p.space])}</b></td><td class="money">${fmt(p.docs.length)}</td><td class="money">${fmt(p.qty)}</td><td class="money">${fmt(p.total)} ₫</td><td class="money">${fmt(p.products.filter(x=>!x.existingId).length)}</td></tr>`).join('')||'<tr><td colspan="5">Không có phiếu nào để ghi sổ.</td></tr>'}</tbody></table>
    ${sk.existing.length||sk.early.length||sk.closed.length||parsed.cancelled||parsed.drafts?`<p class="import-warn">Bỏ qua: ${[sk.existing.length?fmt(sk.existing.length)+' phiếu đã có':'',sk.early.length?fmt(sk.early.length)+' phiếu trước ngày ghi sổ':'',sk.closed.length?fmt(sk.closed.length)+' phiếu trong kỳ đã khoá sổ':'',parsed.cancelled?fmt(parsed.cancelled)+' dòng đã huỷ':'',parsed.drafts?fmt(parsed.drafts)+' dòng phiếu tạm':''].filter(Boolean).join(' · ')}.</p>`:''}
    ${newProd.length?`<h3>Mã hàng sẽ tạo mới (${fmt(newProd.length)})</h3><p class="muted">${newProd.map(x=>`${esc(x.code)} – ${esc(SPACE_LABEL[x.space])}`).join(' · ')}</p>`:''}
    <p class="cloud-error" data-error></p>
    <div class="modal-actions"><button class="btn outline" data-close>Đóng</button><button class="btn primary" data-go ${total?'':'disabled'}>Nhập ${fmt(total)} phiếu nhập</button></div>`;
    m.body.querySelector('[data-from]').onchange=e=>{from=e.target.value;draw()};
    m.body.querySelector('[data-only]')?.addEventListener('change',e=>{only=e.target.value;draw()});
    m.body.querySelector('[data-close]').onclick=m.close;
    m.body.querySelector('[data-go]').onclick=run;
  };
  const run=async()=>{
    const go=m.body.querySelector('[data-go]');go.disabled=true;go.textContent='Đang nhập…';
    const batchId=uuid(),done=[];
    try{
      for(const space of ['giay','nep','khac']){
        if(!plan.parts[space]?.docs.length)continue;
        const {result,data}=await c.updateSpace(space,next=>{
          const fresh=planPurchases({...states,[space]:next},parsed,{from,only});
          return applyPurchases(next,fresh.parts[space],{makeId:c.id,batchId,source:file.name});
        });
        states[space]=data;c.onSpaceData?.(space,data);done.push({space,...result});
      }
    }catch(e){m.body.querySelector('[data-error]').textContent='Lỗi khi nhập: '+e.message+(done.length?' (các kho đã nhập xong vẫn được giữ, nhập lại file sẽ bỏ qua phiếu đã có)':'');go.disabled=false;go.textContent='Thử lại';return}
    m.body.innerHTML=`<div class="import-report"><h3>Đã nhập phiếu nhập hàng</h3>${done.map(d=>`<p><b>${esc(SPACE_LABEL[d.space])}</b>: ${fmt(d.docs)} phiếu · tiền hàng ${fmt(d.total)} ₫ · ${fmt(d.createdProducts)} mã hàng mới</p>`).join('')||'<p>Không có phiếu mới (đã nhập trước đó).</p>'}</div>
    <div class="modal-actions"><button class="btn outline danger-btn" data-undo>Xoá lần nhập này</button><button class="btn primary" data-close>Xong</button></div><p class="cloud-error" data-error></p>`;
    m.body.querySelector('[data-close]').onclick=m.close;
    m.body.querySelector('[data-undo]').onclick=async()=>{
      if(!confirm('Xoá toàn bộ phiếu nhập của lần nhập này? Tồn kho và công nợ nhà cung cấp sẽ trở lại như trước khi nhập.'))return;
      try{let n=0;for(const d of done){const {result,data}=await c.updateSpace(d.space,next=>undoPurchases(next,batchId));n+=result;c.onSpaceData?.(d.space,data)}c.toast(`Đã xoá ${fmt(n)} phiếu nhập của lần nhập này`);m.close()}
      catch(e){m.body.querySelector('[data-error]').textContent=e.message}
    };
    c.toast('Đã nhập phiếu nhập hàng');
  };
  draw();
}

// Xuất Excel phiếu nhập của kho đang mở, cùng mẫu với file KiotViet.
export function exportPurchases(state,{name='',from='',to=''}={}){
  if(!window.XLSX)throw Error('Chưa tải được bộ xuất Excel.');
  const rows=exportRows(state,{from,to});if(rows.length<2)throw Error('Không có phiếu nhập mua nào'+(from||to?' trong khoảng ngày này':'')+'.');
  const ws=window.XLSX.utils.aoa_to_sheet(rows);ws['!cols']=[12,18,14,24,14,20,12,10,14,14,28,8,20,10,12,14,10].map(wch=>({wch}));
  const book=window.XLSX.utils.book_new();window.XLSX.utils.book_append_sheet(book,ws,'Chi tiet nhap hang');
  window.XLSX.writeFile(book,`DanhSachChiTietNhapHang${name?'_'+name:''}${from?'_'+from:''}${to?'_'+to:''}.xlsx`);
  return rows.length-1;
}
