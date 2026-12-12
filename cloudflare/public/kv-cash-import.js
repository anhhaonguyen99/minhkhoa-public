// Nhập phiếu thu / chi từ file Sổ quỹ xuất ở KiotViet (cột: Mã phiếu, Thời gian, Loại thu chi,
// Người nộp/nhận, Giá trị, Ghi chú) vào Sổ quỹ chung.
//  - Giữ nguyên mã phiếu KiotViet (TNH…, TTM…, TNHHD…). Phiếu có mã đã có trong sổ thì bỏ qua, nên nhập
//    lại cùng một file không bị trùng.
//  - Quỹ: chọn theo đầu mã (VD TNH → tài khoản ngân hàng, TTM → tiền mặt). Sau khi nhập, quỹ nào chưa có
//    đầu mã riêng thì nhận đầu mã dùng nhiều nhất, để phiếu lập mới trong app lấy tiếp số (TNH001242…).
//  - Thu của khách: tìm khách theo tên (bỏ dấu); tên KiotViet kiểu "NẸP NÔNG DU" / "VÁN KIM LONG" thử thêm
//    tên không có chữ đầu (và "GIẤY …"). Ghi cho kho: tên bắt đầu NẸP → Kho nẹp, VÁN → Kho khác, còn lại theo kho
//    khách mua nhiều đơn nhất. Tất cả sửa được ở màn xem trước.
//  - Nghi trùng: đã có phiếu thu (chưa huỷ) cùng khách, cùng ngày, cùng số tiền (thường là phiếu nhập
//    tay trước đó) → mặc định không nhập, tích chọn nếu vẫn muốn nhập.
import {modal} from './compact-ui.js';
import {esc} from './workspace-redesign.js';
import {postVoucher,CASH_REASONS} from './cashbook.js';
import {prepareCommon,ensureCustomer,COMMON} from './common-book.js';
import {debtChanged} from './all-spaces.js';
import {gidOf,foldName} from './customer-sync.js';
import {KHO_IDS,KHO_LABEL,DEFAULT_KHO,cleanKho} from './kho-tag.js';
import {refreshFunds} from './common-cash.js';

const fmt=n=>new Intl.NumberFormat('vi-VN').format(Math.round(Number(n||0)));
const pad=n=>String(n).padStart(2,'0');
const dmy=d=>d.slice(8,10)+'/'+d.slice(5,7)+'/'+d.slice(0,4);
const HEAD={code:'mã phiếu',time:'thời gian',type:'loại thu chi',party:'người nộp/nhận',amount:'giá trị',note:'ghi chú'};

// Thời gian: số ngày kiểu Excel, Date, hoặc chuỗi "dd/mm/yyyy hh:mm[:ss]" / "yyyy-mm-dd hh:mm".
export function kvTime(v){
  if(typeof v==='number'&&v>20000){const ms=Math.round((v-25569)*864e5),d=new Date(ms);return `${d.getUTCFullYear()}-${pad(d.getUTCMonth()+1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`}
  if(v instanceof Date&&!isNaN(v))return `${v.getFullYear()}-${pad(v.getMonth()+1)}-${pad(v.getDate())}T${pad(v.getHours())}:${pad(v.getMinutes())}`;
  const s=String(v??'').trim();let m=/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/.exec(s);
  if(m)return `${m[3]}-${pad(m[2])}-${pad(m[1])}T${pad(m[4]||8)}:${m[5]||'00'}`;
  m=/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{1,2}):(\d{2}))?/.exec(s);
  return m?`${m[1]}-${m[2]}-${m[3]}T${pad(m[4]||8)}:${m[5]||'00'}`:'';
}
const num=v=>typeof v==='number'?v:Number(String(v??'').replace(/[.\s₫]/g,'').replace(',','.'));

// aoa: mảng các dòng (dòng đầu là tiêu đề). Trả {rows, errors}.
export function parseKvCash(aoa){
  const nfc=v=>String(v??'').normalize('NFC').replace(/\s+/g,' ').trim(),head=(aoa[0]||[]).map(x=>nfc(x).toLowerCase()),col={};
  for(const [k,label] of Object.entries(HEAD))col[k]=head.indexOf(label);
  if(col.code<0||col.time<0||col.amount<0)throw Error('File không đúng mẫu Sổ quỹ KiotViet (cần các cột Mã phiếu, Thời gian, Loại thu chi, Người nộp/nhận, Giá trị, Ghi chú).');
  const rows=[],errors=[];
  aoa.slice(1).forEach((r,i)=>{const get=k=>col[k]<0?'':r[col[k]];const code=String(get('code')??'').trim().toUpperCase();if(!code)return;
    const at=kvTime(get('time')),raw=num(get('amount')),typeText=nfc(get('type')),party=nfc(get('party')),note=nfc(get('note'));
    if(!at)return errors.push(`Dòng ${i+2} (${code}): thời gian không đọc được.`);
    if(!Number.isFinite(raw)||Math.round(raw)===0)return errors.push(`Dòng ${i+2} (${code}): giá trị không hợp lệ.`);
    const kind=raw<0||/^(phiếu\s+)?chi\b/i.test(typeText)?'payment':'receipt',t=typeText.toLowerCase();
    let reason=kind==='receipt'?(/khách/.test(t)&&party?'customer':'other_income'):(/nhà cung cấp|ncc/.test(t)?'supplier':'other_expense');
    if(reason==='supplier'&&!party)reason='other_expense';
    rows.push({code,at,date:at.slice(0,10),typeText,party,amount:Math.abs(Math.round(raw)),note,kind,reason,base:code.replace(/\d+$/,'').replace(/HD$/,'')||code});
  });
  return {rows:rows.sort((a,b)=>a.at.localeCompare(b.at)||a.code.localeCompare(b.code)),errors};
}

// Tên KiotViet có chữ nhóm hàng: "NẸP NÔNG DU", "VÁN KIM LONG", "KHÁCH LẺ ( VÁN )" (phân biệt VÁN với VĂN).
const upper=s=>String(s??'').normalize('NFC').toUpperCase().trim();
const coreName=s=>upper(s).replace(/^(NẸP|VÁN|GIẤY)\s+/,'').replace(/\(\s*VÁN\s*\)$/,'').trim();
// Tìm khách theo tên: trả gid (hoặc '' nếu không có / nhiều khách cùng tên).
export function customerMatcher(spaces){
  const by=new Map();
  for(const sp of spaces)for(const cu of sp.data?.customers||[]){const f=foldName(cu.name);if(!f)continue;const set=by.get(f)||new Set();set.add(gidOf(cu));by.set(f,set)}
  return name=>{const f=foldName(name),core=foldName(coreName(name));for(const k of [f,core,'giay'+core]){const s=by.get(k);if(s?.size===1)return [...s][0]}return ''};
}
// Kho mặc định cho một người nộp: theo tên, rồi theo kho khách có nhiều hoá đơn nhất.
export function khoGuesser(spaces){
  const count=new Map();
  for(const sp of spaces){if(!KHO_LABEL[sp.id])continue;const d=sp.data||{},g=new Map((d.customers||[]).map(x=>[x.id,gidOf(x)]));
    for(const o of d.orders||[]){const k=g.get(o.customerId);if(!k)continue;const m=count.get(k)||{};m[sp.id]=(m[sp.id]||0)+1;count.set(k,m)}}
  return (name,gid)=>{const t=upper(name);if(/^NẸP\s/.test(t))return 'nep';if(/^VÁN\s|\(\s*VÁN\s*\)$/.test(t))return 'khac';
    const m=count.get(gid);if(!m)return DEFAULT_KHO;return Object.entries(m).sort((a,b)=>b[1]-a[1]||(a[0]===DEFAULT_KHO?-1:1))[0][0]};
}

// Lập kế hoạch nhập. common: dữ liệu sổ chung. choices: {funds:{base:accountId}, parties:{name:{key,kho}}, otherKho, include:Set(code)}.
export function planKvImport(rows,common,choices){
  const have=new Set([...(common.cashVouchers||[]).map(v=>String(v.no).toUpperCase()),...(common.deletedDocs||[]).filter(d=>d.kind==='cash_voucher').map(d=>String(d.docNo).toUpperCase())]);
  const custGid=new Map((common.customers||[]).map(x=>[x.id,gidOf(x)]));
  const live=new Set((common.cashVouchers||[]).filter(v=>v.status!=='cancelled'&&v.reason==='customer').map(v=>`${custGid.get(v.customerId)}|${v.date}|${v.amount}`));
  const out=[];const seen=new Set();
  for(const r of rows){
    const it={...r,status:'new',accountId:choices.funds[r.base]||'',key:'',kho:cleanKho(choices.otherKho)};
    if(have.has(r.code)||seen.has(r.code)){it.status='exists';out.push(it);continue}seen.add(r.code);
    if(r.reason==='customer'){const p=choices.parties[r.party]||{};it.key=p.key||'';it.kho=cleanKho(p.kho);
      if(!it.key)it.status='nocustomer';else if(live.has(`${it.key}|${r.date}|${r.amount}`)&&!choices.include?.has(r.code))it.status='duplicate'}
    if(it.status==='new'&&!it.accountId)it.status='nofund';
    out.push(it);
  }
  return out;
}

// Ghi các phiếu (status 'new') vào sổ chung next. Trả số phiếu đã ghi.
export function applyKvImport(next,items,spaces,makeId,batch){
  prepareCommon(next);let n=0;
  const have=new Set(next.cashVouchers.map(v=>String(v.no).toUpperCase()));
  for(const it of items){if(it.status!=='new'||have.has(it.code))continue;
    const customerId=it.reason==='customer'?ensureCustomer(next,it.key,spaces).id:'';
    const v=postVoucher(next,{kind:it.kind,date:it.date,accountId:it.accountId,reason:it.reason,customerId,party:it.reason==='customer'?'':it.party,amount:it.amount,no:it.code,note:it.note||(it.reason==='customer'?'Khách hàng thanh toán':'')},makeId);
    Object.assign(v,{soldAt:it.at+':00+07:00',kho:it.kho,importSource:'KiotViet',importBatch:batch,kvType:it.typeText});have.add(it.code);n++}
  return n;
}
// Quỹ chưa có đầu mã: nhận đầu mã dùng nhiều nhất trong đợt nhập (để phiếu mới lấy số tiếp theo).
export function adoptPrefixes(next,items){
  for(const kind of ['receipt','payment']){const field=kind==='receipt'?'receiptPrefix':'paymentPrefix',tally=new Map();
    for(const it of items)if(it.status==='new'&&it.kind===kind){const m=tally.get(it.accountId)||new Map();m.set(it.base,(m.get(it.base)||0)+1);tally.set(it.accountId,m)}
    for(const [id,m] of tally){const a=next.cashAccounts.find(x=>x.id===id);if(a&&!a[field])a[field]=[...m].sort((x,y)=>y[1]-x[1])[0][0]}}
}

// ---- giao diện -----------------------------------------------------------------------------
export function openKvCashImport(c,done){
  if(c.readonly)return;
  const m=modal('Nhập phiếu thu chi từ KiotViet');m.root.querySelector('.commerce-dialog')?.classList.add('kv-import-dialog');
  m.body.innerHTML=`<p>Chọn file Excel Sổ quỹ xuất từ KiotViet (Sổ quỹ → Xuất file). Mã phiếu KiotViet được giữ nguyên; phiếu đã có trong sổ sẽ bỏ qua.</p>
    <label class="btn primary kv-file-btn">Chọn file Excel<input type="file" accept=".xlsx,.xls" hidden data-kv-file></label><div data-kv-preview></div>`;
  m.body.querySelector('[data-kv-file]').onchange=async e=>{const f=e.target.files[0];if(!f)return;const box=m.body.querySelector('[data-kv-preview]');box.innerHTML='<p>Đang đọc file và tải số liệu các kho…</p>';
    try{if(!window.XLSX)throw Error('Chưa tải được bộ đọc Excel, tải lại trang rồi thử lại.');
      const wb=window.XLSX.read(await f.arrayBuffer(),{type:'array'}),aoa=window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{header:1,raw:true,defval:''});
      const parsed=parseKvCash(aoa);if(!parsed.rows.length)throw Error('File không có phiếu nào.');
      const spaces=await c.loadAllSpaces(),common=prepareCommon(structuredClone(spaces.find(s=>s.id===COMMON)?.data||(await c.readSpace(COMMON)).data||{}));
      preview(c,m,box,parsed,spaces,common,f.name,done)}catch(err){box.innerHTML=`<p class="cloud-error">${esc(err.message)}</p>`}};
}

function preview(c,m,box,{rows,errors},spaces,common,fileName,done){
  const match=customerMatcher(spaces),guess=khoGuesser(spaces),accounts=common.cashAccounts.filter(a=>!a.closed);
  const customers=[...new Map(spaces.flatMap(s=>s.data?.customers||[]).map(x=>[gidOf(x),x])).values()].sort((a,b)=>String(a.name).localeCompare(String(b.name),'vi'));
  const bases=[...new Set(rows.map(r=>r.base))],bank=accounts.find(a=>a.type==='bank'),cash=accounts.find(a=>a.type!=='bank')||accounts[0];
  const choices={funds:Object.fromEntries(bases.map(b=>[b,/NH/.test(b)?(bank?.id||'__new'):cash?.id||''])),parties:{},otherKho:DEFAULT_KHO,include:new Set()};
  const payers=[...new Set(rows.filter(r=>r.reason==='customer').map(r=>r.party))];
  for(const p of payers){const key=match(p);choices.parties[p]={key,kho:guess(p,key)}}
  payers.sort((a,b)=>(choices.parties[a].key?1:0)-(choices.parties[b].key?1:0)||a.localeCompare(b,'vi')); // chưa khớp khách lên đầu
  let newBankName='Tài khoản ngân hàng';
  const stat=xs=>`${fmt(xs.length)} phiếu · ${fmt(xs.reduce((n,r)=>n+r.amount,0))} ₫`;
  const draw=()=>{
    const items=planKvImport(rows,common,choices);
    const by=s=>items.filter(x=>x.status===s),ok=by('new'),dups=items.filter(x=>x.status==='duplicate'||choices.include.has(x.code)),dates=rows.map(r=>r.date).sort();
    box.innerHTML=`<p class="kv-summary"><b>${esc(fileName)}</b>: ${stat(rows)} (${dmy(dates[0])} – ${dmy(dates.at(-1))}) · thu ${fmt(rows.filter(r=>r.kind==='receipt').length)}, chi ${fmt(rows.filter(r=>r.kind==='payment').length)}.</p>
    ${errors.length?`<p class="cloud-error">${errors.length} dòng không đọc được: ${esc(errors.slice(0,5).join(' · '))}${errors.length>5?'…':''}</p>`:''}
    <h3>1. Quỹ theo đầu mã phiếu</h3><div class="commerce-table"><table class="data-table"><thead><tr><th>Đầu mã</th><th>Số phiếu</th><th>Ghi vào quỹ</th></tr></thead><tbody>${bases.map(b=>`<tr><td><b>${esc(b)}</b>… <small>VD ${esc(rows.find(r=>r.base===b).code)}</small></td><td>${stat(rows.filter(r=>r.base===b))}</td>
      <td><select data-kv-fund="${esc(b)}">${accounts.map(a=>`<option value="${esc(a.id)}" ${choices.funds[b]===a.id?'selected':''}>${esc(a.name)}${a.type==='bank'?' (ngân hàng)':''}</option>`).join('')}<option value="__new" ${choices.funds[b]==='__new'?'selected':''}>＋ Tạo tài khoản ngân hàng mới</option></select></td></tr>`).join('')}</tbody></table></div>
    ${Object.values(choices.funds).includes('__new')?`<label class="kv-newbank">Tên tài khoản ngân hàng mới<input data-kv-bankname value="${esc(newBankName)}"></label><p class="muted">Số dư đầu của tài khoản mới để 0; nhập lại ở "Quỹ &amp; tài khoản" nếu cần.</p>`:''}
    <h3>2. Người nộp → khách hàng và kho (${payers.length} người)</h3>
    <div class="commerce-table kv-party-table"><table class="data-table"><thead><tr><th>Tên trên KiotViet</th><th>Số phiếu</th><th>Khách hàng trong app</th><th>Ghi cho kho</th></tr></thead><tbody>${payers.map(p=>{const ch=choices.parties[p],xs=rows.filter(r=>r.reason==='customer'&&r.party===p);
      return `<tr class="${ch.key?'':'kv-missing'}"><td><b>${esc(p)}</b></td><td>${stat(xs)}</td><td><select data-kv-party="${esc(p)}"><option value="">— Chưa chọn: không nhập các phiếu này —</option>${customers.map(x=>`<option value="${esc(gidOf(x))}" ${gidOf(x)===ch.key?'selected':''}>${esc(x.code?x.code+' · ':'')}${esc(x.name)}</option>`).join('')}</select></td>
      <td><select data-kv-kho="${esc(p)}">${KHO_IDS.map(k=>`<option value="${k}" ${k===ch.kho?'selected':''}>${esc(KHO_LABEL[k])}</option>`).join('')}</select></td></tr>`}).join('')}</tbody></table></div>
    <p>Phiếu không phải thu của khách (${fmt(rows.filter(r=>r.reason!=='customer').length)} phiếu: ${[...new Set(rows.filter(r=>r.reason!=='customer').map(r=>CASH_REASONS[r.reason]))].join(', ')||'—'}) ghi cho <select data-kv-other>${KHO_IDS.map(k=>`<option value="${k}" ${k===choices.otherKho?'selected':''}>${esc(KHO_LABEL[k])}</option>`).join('')}</select></p>
    <h3>3. Nghi trùng với phiếu đã có (${fmt(dups.length)})</h3>
    ${dups.length?`<p class="muted">Sổ đã có phiếu thu cùng khách, cùng ngày, cùng số tiền (thường là phiếu nhập tay). Mặc định không nhập; tích chọn nếu đúng là hai lần thu khác nhau.</p><div class="commerce-table"><table class="data-table"><thead><tr><th>Vẫn nhập</th><th>Mã KiotViet</th><th>Thời gian</th><th>Người nộp</th><th class="money">Giá trị</th><th>Phiếu đã có</th></tr></thead><tbody>${dups.map(x=>{const g=new Map(common.customers.map(y=>[y.id,gidOf(y)])),old=common.cashVouchers.filter(v=>v.status!=='cancelled'&&v.reason==='customer'&&g.get(v.customerId)===x.key&&v.date===x.date&&v.amount===x.amount).map(v=>v.no).join(', ');
      return `<tr><td><input type="checkbox" data-kv-include="${esc(x.code)}" ${choices.include.has(x.code)?'checked':''}></td><td>${esc(x.code)}</td><td>${esc(dmy(x.date)+' '+x.at.slice(11))}</td><td>${esc(x.party)}</td><td class="money">${fmt(x.amount)}</td><td>${esc(old)}</td></tr>`}).join('')}</tbody></table></div>`:'<p class="muted">Không có.</p>'}
    <div class="kv-result"><span>Sẽ nhập: <b>${stat(ok)}</b></span>${by('exists').length?`<span>Đã có trong sổ (bỏ qua): ${stat(by('exists'))}</span>`:''}${by('duplicate').length?`<span>Nghi trùng (bỏ qua): ${stat(by('duplicate'))}</span>`:''}${by('nocustomer').length?`<span class="debt">Chưa chọn khách (bỏ qua): ${stat(by('nocustomer'))}</span>`:''}</div>
    <p class="cloud-error" data-error role="alert"></p><div class="modal-actions"><button type="button" class="btn outline" data-close>Đóng</button><button type="button" class="btn primary" data-kv-go ${ok.length?'':'disabled'}>Nhập ${fmt(ok.length)} phiếu</button></div>`;
    box.querySelectorAll('[data-kv-fund]').forEach(s=>s.onchange=()=>{choices.funds[s.dataset.kvFund]=s.value;draw()});
    box.querySelector('[data-kv-bankname]')?.addEventListener('input',e=>{newBankName=e.target.value});
    box.querySelectorAll('[data-kv-party]').forEach(s=>{s.onchange=()=>{const p=s.dataset.kvParty;choices.parties[p].key=s.value;choices.parties[p].kho=guess(p,s.value);draw()};c.enhanceSelect?.(s,'customer')});
    box.querySelectorAll('[data-kv-kho]').forEach(s=>s.onchange=()=>{choices.parties[s.dataset.kvKho].kho=s.value;draw()});
    box.querySelector('[data-kv-other]').onchange=e=>{choices.otherKho=e.target.value;draw()};
    box.querySelectorAll('[data-kv-include]').forEach(x=>x.onchange=()=>{x.checked?choices.include.add(x.dataset.kvInclude):choices.include.delete(x.dataset.kvInclude);draw()});
    box.querySelector('[data-close]').onclick=m.close;
    box.querySelector('[data-kv-go]').onclick=()=>run(items);
  };
  const run=async items=>{const btn=box.querySelector('[data-kv-go]'),err=box.querySelector('[data-error]');btn.disabled=true;
    try{
      if(Object.values(choices.funds).includes('__new')&&!newBankName.trim())throw Error('Nhập tên tài khoản ngân hàng mới.');
      const batch='kv-cash-'+Date.now(),todo=items.filter(x=>x.status==='new'),src=spaces;let bankId='',done_=0;
      // Ghi từng đợt 150 phiếu (mỗi đợt một lần lưu). Lỗi giữa chừng: các đợt trước đã lưu, nhập lại file sẽ bỏ qua phiếu đã có.
      for(let i=0;i<todo.length;i+=150){const part=todo.slice(i,i+150);btn.textContent=`Đang nhập ${fmt(i)}/${fmt(todo.length)}…`;
        const {data,result}=await c.updateSpace(COMMON,next=>{prepareCommon(next);
          if(part.some(x=>x.accountId==='__new')){let a=bankId&&next.cashAccounts.find(x=>x.id===bankId);if(!a){a={id:bankId||c.id('ca'),type:'bank',name:newBankName.trim(),bank:'',accountNumber:'',openingBalance:0,openingDate:todo[0].date};next.cashAccounts.push(a)}bankId=a.id}
          const ready=part.map(x=>x.accountId==='__new'?{...x,accountId:bankId}:x);
          const n=applyKvImport(next,ready,src,p=>c.id(p),batch);adoptPrefixes(next,ready);return n});
        done_+=Number(result)||0;refreshFunds(data.cashAccounts)}
      debtChanged();m.close();c.render?.();c.toast?.(`Đã nhập ${fmt(done_)} phiếu từ KiotViet`);done?.();
    }catch(e){err.textContent='Lỗi: '+e.message+' — các phiếu đã lưu trước lỗi vẫn giữ; chọn lại file để nhập tiếp phần còn lại.';btn.disabled=false;btn.textContent='Thử lại'}};
  draw();
}
