// "Nhập trả hàng (Excel)": preview per warehouse, then post the returns.
import {modal} from './compact-ui.js';
import {esc} from './workspace-redesign.js';
import {parseReturnFile,planReturns,applyReturns,undoReturns,SPACE_LABEL} from './return-import.js';

const NF_VN=new Intl.NumberFormat('vi-VN'),fmt=n=>NF_VN.format(Math.round(Number(n||0)));
const dmy=d=>d?d.slice(8,10)+'/'+d.slice(5,7)+'/'+d.slice(0,4):'';
const uuid=()=>globalThis.crypto?.randomUUID?.()||'10000000-1000-4000-8000-100000000000'.replace(/[018]/g,c=>(c^(crypto.getRandomValues(new Uint8Array(1))[0]&15)>>c/4).toString(16));

export async function openReturnImport(file,c){
  const m=modal('Nhập trả hàng · '+file.name);m.root.querySelector('.commerce-dialog').classList.add('import-dialog','return-import');
  m.body.innerHTML='<p>Đang đọc file…</p>';
  let parsed,states;
  try{
    if(!window.XLSX)throw Error('Chưa tải được bộ đọc Excel. Kiểm tra mạng rồi thử lại.');
    const wb=window.XLSX.read(await file.arrayBuffer(),{type:'array',cellDates:true});
    parsed=parseReturnFile(window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{header:1,raw:true,defval:null}));
    if(!parsed.returns.length)throw Error('File không có phiếu trả hàng nào.');
    states=Object.fromEntries((await c.loadAllSpaces()).filter(s=>['giay','nep','khac'].includes(s.id)).map(s=>[s.id,s.data]));
  }catch(e){m.body.innerHTML=`<p class="cloud-error">${esc(e.message)}</p>`;return}
  let from=parsed.from,plan;
  const draw=()=>{
    plan=planReturns(states,parsed,{from});
    const parts=Object.values(plan.parts).filter(p=>p.docs.length),total=parts.reduce((n,p)=>n+p.docs.length,0),split=new Set(parts.flatMap(p=>p.docs).filter(d=>d.docNo!==d.no).map(d=>d.no)).size;
    const newCust=parts.flatMap(p=>p.customers.filter(x=>!x.existingId).map(x=>({...x,space:p.space}))),newProd=parts.flatMap(p=>p.products.filter(x=>!x.existingId).map(x=>({...x,space:p.space})));
    const sk=plan.skipped;
    m.body.innerHTML=`<div class="import-cards"><div><span>Phiếu trả trong file</span><strong>${fmt(parsed.returns.length)}</strong></div><div><span>Thời gian</span><strong>${dmy(parsed.from)} → ${dmy(parsed.to)}</strong></div><div><span>Tổng tiền trả khách</span><strong>${fmt(parsed.returns.reduce((n,r)=>n+r.total,0))} ₫</strong></div></div>
    <p class="period-intro">Mỗi phiếu trả: <b>nhập lại hàng vào kho</b> (lô mới theo ngày trả) và <b>giảm công nợ khách</b> đúng số "Cần trả khách". Phiếu có ghi chú là số hoá đơn (VD 129174) được gắn với hoá đơn gốc HD129174. File chỉ có giá của PALLET; giá các dòng giấy được ước theo giá gần nhất của khách, tổng tiền luôn đúng bằng file.</p>
    <label class="post-from">Ghi sổ các phiếu từ ngày <input type="date" data-from value="${from}"></label>
    <table class="data-table"><thead><tr><th>Kho</th><th class="money">Phiếu</th><th class="money">Giảm công nợ</th><th class="money">Khách mới</th><th class="money">Mã hàng mới</th></tr></thead><tbody>
    ${parts.map(p=>`<tr><td><b>${esc(SPACE_LABEL[p.space])}</b></td><td class="money">${fmt(p.docs.length)}</td><td class="money">${fmt(p.credit)} ₫</td><td class="money">${fmt(p.customers.filter(x=>!x.existingId).length)}</td><td class="money">${fmt(p.products.filter(x=>!x.existingId).length)}</td></tr>`).join('')||'<tr><td colspan="5">Không có phiếu nào để ghi sổ.</td></tr>'}</tbody></table>
    ${split?`<p class="muted">${fmt(split)} phiếu có hàng của nhiều kho được tách theo kho (số phiếu thêm đuôi -GIAY / -KHAC).</p>`:''}
    ${sk.existing.length||sk.early.length||sk.closed.length?`<p class="import-warn">Bỏ qua: ${[sk.existing.length?fmt(sk.existing.length)+' phiếu đã có':'',sk.early.length?fmt(sk.early.length)+' phiếu trước ngày ghi sổ':'',sk.closed.length?fmt(sk.closed.length)+' phiếu trong kỳ đã khoá sổ':''].filter(Boolean).join(' · ')}.</p>`:''}
    ${newCust.length?`<h3>Khách hàng sẽ tạo mới (${fmt(newCust.length)})</h3><p class="muted">${newCust.map(x=>`${esc(x.name)}${x.code?' ('+esc(x.code)+')':''} – ${esc(SPACE_LABEL[x.space])}`).join(' · ')}</p>`:''}
    ${newProd.length?`<h3>Mã hàng sẽ tạo mới (${fmt(newProd.length)})</h3><p class="muted">${newProd.map(x=>`${esc(x.code)} – ${esc(SPACE_LABEL[x.space])}`).join(' · ')}</p>`:''}
    <p class="cloud-error" data-error></p>
    <div class="modal-actions"><button class="btn outline" data-close>Đóng</button><button class="btn primary" data-go ${total?'':'disabled'}>Nhập ${fmt(total)} phiếu trả</button></div>`;
    m.body.querySelector('[data-from]').onchange=e=>{from=e.target.value;draw()};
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
          const fresh=planReturns({...states,[space]:next},parsed,{from});
          return applyReturns(next,fresh.parts[space],{makeId:c.id,nextCustomerCode:c.nextCustomerCode,batchId,source:file.name});
        });
        states[space]=data;c.onSpaceData?.(space,data);done.push({space,...result});
      }
    }catch(e){m.body.querySelector('[data-error]').textContent='Lỗi khi nhập: '+e.message+(done.length?' (các kho đã nhập xong vẫn được giữ, nhập lại file sẽ bỏ qua phiếu đã có)':'');go.disabled=false;go.textContent='Thử lại';return}
    m.body.innerHTML=`<div class="import-report"><h3>Đã nhập phiếu trả hàng</h3>${done.map(d=>`<p><b>${esc(SPACE_LABEL[d.space])}</b>: ${fmt(d.docs)} phiếu · giảm công nợ ${fmt(d.credit)} ₫ · ${fmt(d.createdCustomers)} khách mới · ${fmt(d.createdProducts)} mã hàng mới</p>`).join('')||'<p>Không có phiếu mới (đã nhập trước đó).</p>'}</div>
    <div class="modal-actions"><button class="btn outline danger-btn" data-undo>Xoá lần nhập này</button><button class="btn primary" data-close>Xong</button></div><p class="cloud-error" data-error></p>`;
    m.body.querySelector('[data-close]').onclick=m.close;
    m.body.querySelector('[data-undo]').onclick=async()=>{
      if(!confirm('Xoá toàn bộ phiếu trả của lần nhập này? Tồn kho và công nợ sẽ trở lại như trước khi nhập.'))return;
      try{let n=0;for(const d of done){const {result,data}=await c.updateSpace(d.space,next=>undoReturns(next,batchId));n+=result;c.onSpaceData?.(d.space,data)}c.toast(`Đã xoá ${fmt(n)} phiếu trả của lần nhập này`);m.close()}
      catch(e){m.body.querySelector('[data-error]').textContent=e.message}
    };
    c.toast('Đã nhập phiếu trả hàng');
  };
  draw();
}
