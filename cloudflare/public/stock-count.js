// Kiểm kê theo file KiotViet (Xuất nhập tồn theo mã hàng, cột "Tồn cuối kỳ"), chỉ admin.
// Đưa tồn mọi mã về 0 rồi đặt lại đúng số trong file, tính đến hết ngày kiểm kê (D):
//  - mỗi pallet còn tồn tại D có một dòng điều chỉnh về 0;
//  - số trong file vào một pallet kiểm kê mới "<MÃ>-ddmmyy-KK" (số âm thì pallet đó âm);
//  - mã trong file chưa có trong app được tạo mới;
//  - mã không có trong file: đã có chứng từ → tồn về 0 + Ngừng kinh doanh; chưa từng dùng → xoá;
//    mã tạo sau ngày D giữ nguyên.
// Bước 1 tạo một cặp phiếu "Cân đối tồn kho" (nhập / xuất) ngày D, chờ duyệt. Bước 2 (admin) duyệt cả
// hai trong cùng một lần lưu, chuyển các dòng hoá đơn sau ngày D đang lấy từ pallet cũ sang pallet
// kiểm kê, và ngừng KD / xoá mã. Phiếu ghi ngày D nên các dòng bán chưa gán pallet trong ngày D có thể
// lấy theo thứ tự nhập vào pallet mới: số trên phiếu được tính lặp cho tới khi tồn cuối ngày D khớp file.
import {palletLedger} from './warehouse.js';
import {ADJUSTMENT,prepareWarehouse,docPrefix,nextDocNo} from './approval.js';
import {modal} from './compact-ui.js';
import {esc} from './workspace-redesign.js';

const NF=new Intl.NumberFormat('vi-VN'),fmt=n=>NF.format(Math.round(Number(n||0)*1000)/1000);
const EPS=1e-6,dmy=d=>d?d.slice(8,10)+'/'+d.slice(5,7)+'/'+d.slice(0,4):'';
const UNITS=new Set(['tờ','tấm','cuộn','lít','cái','kg','m','mét','bộ','hộp','thùng','cây','l']);
export const countLot=(code,date)=>`${String(code).replace(/\s+/g,'').toUpperCase()}-${date.slice(8,10)}${date.slice(5,7)}${date.slice(2,4)}-KK`;

// File "ProducInOutStock": dòng tiêu đề có "Mã hàng", "Tên hàng", "Tồn cuối kỳ".
export function parseKvStock(aoa){
  const norm=v=>String(v??'').normalize('NFC').trim();
  const h=aoa.findIndex(r=>r.some(c=>norm(c)==='Mã hàng')&&r.some(c=>/^Tồn cuối kỳ$/i.test(norm(c))));
  if(h<0)throw Error('File không đúng mẫu Xuất nhập tồn KiotViet (cần cột Mã hàng, Tên hàng, Tồn cuối kỳ).');
  const head=aoa[h].map(norm),col={code:head.indexOf('Mã hàng'),name:head.indexOf('Tên hàng'),qty:head.findIndex(c=>/^Tồn cuối kỳ$/i.test(c))};
  const rows=[],seen=new Set();
  for(const r of aoa.slice(h+1)){
    const code=norm(r[col.code]),q=r[col.qty];
    if(!code||/^SL mặt hàng/i.test(code))continue;
    const qty=typeof q==='number'?q:Number(String(q).replace(/\./g,'').replace(',','.'));
    if(!Number.isFinite(qty))throw Error(`Số tồn của mã ${code} không hợp lệ.`);
    if(seen.has(code))throw Error(`Mã ${code} lặp lại trong file.`);
    seen.add(code);rows.push({code,name:norm(r[col.name]),qty});
  }
  if(!rows.length)throw Error('File không có dòng mã hàng nào.');
  return rows;
}
function splitName(full){const m=/^(.*\S)\s*\(([^()]+)\)$/.exec(full);return m&&UNITS.has(m[2].trim().toLocaleLowerCase('vi'))?{name:m[1].trim(),unit:m[2].trim()}:{name:full,unit:'TỜ'}}
// id kiểu "p-<thời gian base36>-xxxx": thời điểm tạo mã.
const createdAt=id=>{const m=/^[a-z]+-([0-9a-z]{6,10})-/.exec(id||'');const t=m?parseInt(m[1],36):NaN;return t>1.6e12&&t<4e12?t:NaN};
const endOfDayVN=d=>Date.parse(d+'T23:59:59+07:00');

function usedIds(s){const used=new Set();for(const list of [s.orders,s.inventoryDocs,s.drafts,s.purchaseDrafts])for(const d of list||[])for(const l of d.lines||[])used.add(l.productId);return used}
function eventsUpTo(s,p,D){const l=palletLedger(s,p,D);return l.moves.length>0}

// Kế hoạch: mã mới, số đích từng mã, mã ngừng KD / xoá, dòng hoá đơn sau D đổi pallet.
export function planStockCount(state,rows,D,makeId){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(D))throw Error('Chọn ngày kiểm kê.');
  const byCode=new Map(state.products.map(p=>[p.code,p])),used=usedIds(state),cut=endOfDayVN(D);
  const created=[],targets=new Map(),discontinue=[],remove=[],kept=[],inFile=[];
  for(const r of rows){
    let p=byCode.get(r.code);
    if(!p){const {name,unit}=splitName(r.name||r.code);p={id:makeId('p'),code:r.code,name,group:'Khác',unit,purchasePrice:0,defaultPrice:0,openingStock:0,reorder:0};created.push(p)}
    if(p.trackStock===false)continue;
    targets.set(p.id,r.qty);inFile.push({p,qty:r.qty});
  }
  const fileCodes=new Set(rows.map(r=>r.code));
  for(const p of state.products){
    if(fileCodes.has(p.code))continue;
    const t=createdAt(p.id);
    if(!used.has(p.id)){if(t>cut){kept.push(p);continue}remove.push(p);continue}
    if(p.trackStock!==false&&!eventsUpTo(state,p,D)){kept.push(p);continue}  // chỉ có phát sinh sau ngày D
    discontinue.push(p);if(p.trackStock!==false)targets.set(p.id,0);
  }
  return {date:D,created,targets,discontinue,remove,kept,inFile};
}

// Dòng phiếu từ bảng chênh lệch {pid → {pallet → delta}}.
function buildDocs(deltas,D,batch,makeId,prior){
  const lines={receipt:[],issue:[]};
  for(const [pid,m] of deltas)for(const [code,d] of m){if(Math.abs(d)<EPS)continue;lines[d>0?'receipt':'issue'].push({id:prior?.get(pid+'|'+code)||makeId('kk-line'),productId:pid,palletCode:code,qty:Math.abs(Math.round(d*1e6)/1e6),unitCost:0})}
  const mk=(type)=>({id:batch+'-'+(type==='receipt'?'n':'x'),date:D,type,reason:ADJUSTMENT,note:'',stockAction:'adjust',batchId:batch,lines:lines[type]});
  return [mk('receipt'),mk('issue')];
}
const withDocs=(state,docs,status)=>({...state,inventoryDocs:[...state.inventoryDocs.filter(d=>!docs.some(x=>x.id===d.id)),...docs.map(d=>({...d,status}))]});

// Tính lặp số trên phiếu cho tới khi tồn cuối ngày D của mọi mã đích khớp: pallet cũ = 0, pallet KK = số file.
export function solveDocs(state,plan,makeId,batch){
  const pmap=new Map(state.products.map(p=>[p.id,p]));for(const p of plan.created)pmap.set(p.id,p);
  const base={...state,products:[...state.products,...plan.created]},deltas=new Map(),want=(p,code)=>code===countLot(p.code,plan.date)?plan.targets.get(p.id):0;
  for(const [pid,t] of plan.targets){
    const p=pmap.get(pid),m=new Map();deltas.set(pid,m);
    for(const [code,b] of palletLedger(base,p,plan.date).balances)if(Math.abs(b)>EPS)m.set(code,-b);
    if(Math.abs(t)>EPS)m.set(countLot(p.code,plan.date),(m.get(countLot(p.code,plan.date))||0)+t);
  }
  let docs,ok=false,round=0;
  for(;round<12;round++){
    docs=buildDocs(deltas,plan.date,batch,makeId);
    const sim=withDocs(base,docs,'posted');let changed=false;
    for(const [pid,m] of deltas){
      const p=pmap.get(pid),bal=palletLedger(sim,p,plan.date).balances,codes=new Set([...bal.keys(),...m.keys()]);
      for(const code of codes){const r=(want(p,code)||0)-(bal.get(code)||0);if(Math.abs(r)>EPS){m.set(code,(m.get(code)||0)+r);changed=true}}
    }
    if(!changed){ok=true;break}
  }
  if(!ok)throw Error('Không cân được tồn sau nhiều lần tính. Báo lại để kiểm tra.');
  // Tồn sổ ghi trên từng dòng = tồn pallet khi phiếu kia đã duyệt và chính phiếu này chưa (cách app kiểm khi duyệt).
  const [R,I]=docs;
  for(const [doc,other] of [[R,I],[I,R]]){
    const sim=withDocs(base,[other],'posted');
    for(const l of doc.lines){const b=palletLedger(sim,pmap.get(l.productId),plan.date).balances.get(l.palletCode)||0;l.countBaseline=Math.round(b*1e6)/1e6;l.countedQty=Math.round((b+(doc.type==='receipt'?l.qty:-l.qty))*1e6)/1e6}
  }
  return {docs:[R,I].filter(d=>d.lines.length),rounds:round+1};
}

// Dòng hoá đơn sau ngày D của các mã đích đang lấy từ pallet cũ (hoặc chưa gán) → pallet kiểm kê.
export function reassignAfter(state,plan,products){
  const pmap=new Map(products.map(p=>[p.id,p])),old=new Map(),edits=[];
  const base={...state,products};
  for(const pid of plan.targets.keys()){const p=pmap.get(pid);if(p)old.set(pid,new Set(palletLedger(base,p,plan.date).balances.keys()))}
  for(const o of state.orders){
    if(!(o.date>plan.date)||o.status==='cancelled')continue;
    for(const l of o.lines||[]){
      if(!plan.targets.has(l.productId))continue;
      const code=l.palletCode||'',kk=countLot(pmap.get(l.productId).code,plan.date);
      if(code===kk||(code&&!old.get(l.productId)?.has(code)))continue; // pallet nhập sau ngày D: giữ
      edits.push({orderId:o.id,orderNo:o.orderNo,lineId:l.id,productId:l.productId,from:code,to:kk,qty:Number(l.qty)});
    }
  }
  return edits;
}

// Bước 1: thêm mã mới + cặp phiếu chờ duyệt. Lưu kế hoạch trên phiếu nhập để bước 2 dùng lại.
export function applyStep1(next,plan,solved,meta){
  next.products.push(...plan.created);
  const [first]=solved.docs;
  for(const d of solved.docs){
    d.docNo=nextDocNo(next,docPrefix(d.type,ADJUSTMENT));
    d.note=meta.note;prepareWarehouse(d);
  }
  first.kvCount={file:meta.file,date:plan.date,at:new Date().toISOString(),targets:Object.fromEntries(plan.targets),discontinue:plan.discontinue.map(p=>p.id),remove:plan.remove.map(p=>p.id),created:plan.created.map(p=>p.id)};
  next.inventoryDocs.push(...solved.docs);
  return solved.docs;
}

export function pendingCount(state){
  const docs=state.inventoryDocs.filter(d=>d.reason===ADJUSTMENT&&d.status==='pending'&&d.batchId?.startsWith('kk-'));
  const head=docs.find(d=>d.kvCount);if(!head)return null;
  return {head,docs:docs.filter(d=>d.batchId===head.batchId)};
}

// Kiểm lại: duyệt cả cặp phiếu thì tồn cuối ngày D của mỗi mã = số trong file.
export function checkPending(state,pending){
  const {head,docs}=pending,D=head.kvCount.date,sim=withDocs(state,docs,'posted'),bad=[];
  for(const [pid,t] of Object.entries(head.kvCount.targets)){
    const p=state.products.find(p=>p.id===pid);if(!p){bad.push(pid);continue}
    let total=0;for(const [code,b] of palletLedger(sim,p,D).balances){total+=b;if(code!==countLot(p.code,D)&&Math.abs(b)>EPS)bad.push(p.code)}
    if(Math.abs(total-t)>EPS)bad.push(p.code);
  }
  return [...new Set(bad)];
}

// Bước 2: duyệt, đổi pallet hoá đơn sau ngày D, ngừng KD / xoá mã.
export function applyStep2(next,pending){
  const {head,docs}=pending,k=head.kvCount,plan={date:k.date,targets:new Map(Object.entries(k.targets))};
  const edits=reassignAfter(next,plan,next.products);
  for(const e of edits){const o=next.orders.find(o=>o.id===e.orderId),l=o.lines.find(l=>l.id===e.lineId);l.palletCode=e.to}
  for(const d of docs){const x=next.inventoryDocs.find(y=>y.id===d.id);x.status='approved'}
  const stop=new Set(k.discontinue),drop=new Set(k.remove);
  for(const p of next.products)if(stop.has(p.id))p.discontinued=true;
  next.products=next.products.filter(p=>!drop.has(p.id));
  if(Array.isArray(next.lastPrices))next.lastPrices=next.lastPrices.filter(r=>!drop.has(String(r.id||'').split('|')[1]));
  return {edits,discontinued:stop.size,removed:drop.size};
}

// ---- giao diện ----------------------------------------------------------------------------
export function openStockCount(c){
  if(c.readonly||c.role!=='admin')return c.toast('Chỉ admin được kiểm kê theo file.');
  const m=modal('Kiểm kê theo file KiotViet');m.root.querySelector('.commerce-dialog')?.classList.add('kk-dialog');
  const draw=()=>{
    const s=c.getState(),pending=pendingCount(s);
    if(pending)return drawPending(pending);
    const y=new Date(Date.parse(c.now()+'T00:00:00Z')-864e5).toISOString().slice(0,10);
    m.body.innerHTML=`<div class="kk-step"><p>Chọn file <b>Xuất nhập tồn theo mã hàng</b> xuất từ KiotViet (cột Tồn cuối kỳ). Tồn của mọi mã được đưa về 0 rồi đặt lại đúng số trong file, tính đến hết ngày kiểm kê. Bước này chỉ tạo phiếu cân đối <b>chờ duyệt</b>, tồn kho chưa đổi.</p>
      <div class="kk-row"><label>Ngày kiểm kê (tồn cuối ngày)<input type="date" data-kk-date value="${y}"></label><label class="btn primary kv-file-btn">Chọn file Excel<input type="file" accept=".xlsx,.xls" hidden data-kk-file></label></div>
      <div data-kk-preview></div><p class="cloud-error" data-kk-error role="alert"></p></div>`;
    let rows=null,fileName='';
    const preview=()=>{
      const err=m.body.querySelector('[data-kk-error]');err.textContent='';if(!rows)return;
      try{
        const D=m.body.querySelector('[data-kk-date]').value,state=c.getState(),plan=planStockCount(state,rows,D,c.id),batch=c.id('kk');
        const solved=solveDocs(state,plan,c.id,batch),products=[...state.products,...plan.created];
        const before=new Map([...plan.targets.keys()].map(pid=>{const p=products.find(p=>p.id===pid);let t=0;for(const b of palletLedger({...state,products},p,D).balances.values())t+=b;return [pid,t]}));
        const edits=reassignAfter(state,plan,products),sum=a=>a.reduce((n,x)=>n+x,0);
        const fileTotal=sum(rows.map(r=>r.qty)),appTotal=sum([...plan.inFile.map(x=>before.get(x.p.id)||0)]);
        const diff=[...plan.targets].map(([pid,t])=>{const p=products.find(p=>p.id===pid);return {p,app:before.get(pid)||0,file:t,isNew:plan.created.includes(p),stop:plan.discontinue.includes(p)}}).filter(x=>Math.abs(x.app-x.file)>EPS).sort((a,b)=>Math.abs(b.file-b.app)-Math.abs(a.file-a.app));
        const lines=solved.docs.reduce((n,d)=>n+d.lines.length,0);
        m.body.querySelector('[data-kk-preview]').innerHTML=`<div class="kk-sum">
          <div><span>File</span><b>${esc(fileName)}</b><small>${fmt(rows.length)} mã · tổng ${fmt(fileTotal)}</small></div>
          <div><span>Khớp mã trong app</span><b>${fmt(plan.inFile.length-plan.created.length)}</b><small>tồn app ngày ${dmy(D)}: ${fmt(appTotal)}</small></div>
          <div><span>Mã mới tạo</span><b>${fmt(plan.created.length)}</b><small>${esc(plan.created.slice(0,8).map(p=>p.code).join(', ')||'—')}${plan.created.length>8?' …':''}</small></div>
          <div><span>Không có trong file</span><b>${fmt(plan.discontinue.length+plan.remove.length)}</b><small>${fmt(plan.discontinue.length)} về 0 + ngừng KD · ${fmt(plan.remove.length)} xoá (chưa từng dùng)</small></div>
          <div><span>Giữ nguyên</span><b>${fmt(plan.kept.length)}</b><small>tạo / chỉ phát sinh sau ${dmy(D)}: ${esc(plan.kept.slice(0,8).map(p=>p.code).join(', ')||'—')}${plan.kept.length>8?' …':''}</small></div>
          <div><span>Phiếu cân đối</span><b>${fmt(lines)} dòng</b><small>${solved.docs.map(d=>`${d.type==='receipt'?'nhập':'xuất'} ${fmt(d.lines.length)}`).join(' · ')} · tính ${solved.rounds} vòng</small></div>
          <div><span>Hoá đơn sau ${dmy(D)}</span><b>${fmt(edits.length)} dòng</b><small>chuyển sang pallet kiểm kê khi duyệt (${fmt(new Set(edits.map(e=>e.orderId)).size)} hoá đơn)</small></div></div>
          <h3>Mã có chênh lệch (${fmt(diff.length)})</h3><div class="kk-table"><table class="data-table"><thead><tr><th>Mã hàng</th><th>Tên hàng</th><th class="money">Tồn app ${dmy(D)}</th><th class="money">Tồn file</th><th class="money">Chênh</th><th></th></tr></thead><tbody>${diff.slice(0,400).map(x=>`<tr><td><b>${esc(x.p.code)}</b></td><td>${esc(x.p.name)}</td><td class="money">${fmt(x.app)}</td><td class="money">${fmt(x.file)}</td><td class="money ${x.file-x.app<0?'debt':'paid'}">${x.file-x.app>0?'+':''}${fmt(x.file-x.app)}</td><td>${x.isNew?'<span class="chip">mã mới</span>':x.stop?'<span class="chip">không có trong file</span>':''}</td></tr>`).join('')}</tbody></table></div>
          <div class="modal-actions"><button type="button" class="btn outline" data-kk-xlsx>Tải bảng đối chiếu (Excel)</button><button type="button" class="btn primary" data-kk-create>Tạo phiếu cân đối (chờ duyệt)</button></div>`;
        m.body.querySelector('[data-kk-xlsx]').onclick=()=>{
          if(!window.XLSX)return c.toast('Chưa tải được bộ ghi Excel.');
          const all=[...plan.targets].map(([pid,t])=>{const p=products.find(p=>p.id===pid);const a=before.get(pid)||0;return [p.code,p.name,p.unit,a,t,t-a,plan.created.includes(p)?'Mã mới':plan.discontinue.includes(p)?'Không có trong file → về 0, ngừng KD':'']});
          const aoa=[['Mã hàng','Tên hàng','ĐVT','Tồn app '+dmy(D),'Tồn file','Chênh','Ghi chú'],...all,...plan.remove.map(p=>[p.code,p.name,p.unit,0,'','','Xoá (chưa từng dùng)']),...plan.kept.map(p=>[p.code,p.name,p.unit,'','','','Giữ nguyên (tạo / phát sinh sau ngày kiểm kê)']),...edits.map(e=>['','','','','','',`${e.orderNo}: ${products.find(p=>p.id===e.productId)?.code} ${fmt(e.qty)} pallet ${e.from||'(chưa gán)'} → ${e.to}`])];
          const wb=window.XLSX.utils.book_new();window.XLSX.utils.book_append_sheet(wb,window.XLSX.utils.aoa_to_sheet(aoa),'Doi chieu');window.XLSX.writeFile(wb,`kiem-ke-${D}.xlsx`)};
        m.body.querySelector('[data-kk-create]').onclick=async e=>{
          const b=e.currentTarget;if(b.disabled)return;b.disabled=true;
          try{
            const next=structuredClone(c.getState()),plan2=planStockCount(next,rows,D,c.id),solved2=solveDocs(next,plan2,c.id,c.id('kk'));
            applyStep1(next,plan2,solved2,{file:fileName,note:`Kiểm kê theo KiotViet: tồn cuối ngày ${dmy(D)} (file ${fileName})`});
            await c.commit(next);c.render();c.toast('Đã tạo phiếu cân đối chờ duyệt');draw();
          }catch(error){err.textContent=error.message;b.disabled=false}
        };
      }catch(error){err.textContent=error.message}
    };
    m.body.querySelector('[data-kk-file]').onchange=async e=>{
      const f=e.target.files[0];if(!f)return;const err=m.body.querySelector('[data-kk-error]');err.textContent='';
      try{if(!window.XLSX)throw Error('Chưa tải được bộ đọc Excel, tải lại trang rồi thử lại.');
        const wb=window.XLSX.read(await f.arrayBuffer(),{type:'array'});rows=parseKvStock(window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{header:1,raw:true,defval:''}));fileName=f.name;preview()}
      catch(error){err.textContent=error.message}
    };
    m.body.querySelector('[data-kk-date]').onchange=preview;
  };
  const drawPending=pending=>{
    const s=c.getState(),k=pending.head.kvCount,bad=checkPending(s,pending),edits=reassignAfter(s,{date:k.date,targets:new Map(Object.entries(k.targets))},s.products);
    m.body.innerHTML=`<div class="kk-step"><p>Đang có cặp phiếu kiểm kê <b>${pending.docs.map(d=>esc(d.docNo)).join(' + ')}</b> ngày ${dmy(k.date)} chờ duyệt (file ${esc(k.file)}).</p>
      <ul><li>${fmt(Object.keys(k.targets).length)} mã đặt tồn theo file (cả mã về 0)</li> <li>${fmt(k.discontinue.length)} mã ngừng kinh doanh · ${fmt(k.remove.length)} mã xoá</li><li>${fmt(edits.length)} dòng hoá đơn sau ${dmy(k.date)} chuyển sang pallet kiểm kê</li></ul>
      ${bad.length?`<p class="cloud-error">Tồn đã thay đổi từ lúc tạo phiếu (${esc(bad.slice(0,12).join(', '))}${bad.length>12?'…':''}). Xoá cặp phiếu này rồi tạo lại.</p>`:'<p class="paid">Đã kiểm: duyệt xong thì tồn cuối ngày của mọi mã khớp file.</p>'}
      <p class="cloud-error" data-kk-error role="alert"></p>
      <div class="modal-actions"><button type="button" class="btn outline danger-btn" data-kk-drop>Xoá cặp phiếu</button><button type="button" class="btn primary" data-kk-approve ${bad.length?'disabled':''}>Duyệt &amp; áp dụng</button></div></div>`;
    const err=m.body.querySelector('[data-kk-error]');
    m.body.querySelector('[data-kk-approve]').onclick=async e=>{
      const b=e.currentTarget;if(b.disabled)return;if(!confirm('Duyệt cặp phiếu kiểm kê? Tồn kho sẽ đổi theo file, các mã không có trong file được ngừng kinh doanh hoặc xoá.'))return;b.disabled=true;
      try{const next=structuredClone(c.getState()),p=pendingCount(next);if(!p)throw Error('Không còn phiếu chờ duyệt.');if(checkPending(next,p).length)throw Error('Tồn đã thay đổi. Xoá cặp phiếu rồi tạo lại.');
        const r=applyStep2(next,p);await c.commit(next);c.render();c.toast(`Đã duyệt kiểm kê · đổi pallet ${r.edits.length} dòng hoá đơn · ngừng KD ${r.discontinued} · xoá ${r.removed} mã`);m.close();}
      catch(error){err.textContent=error.message;b.disabled=false}
    };
    m.body.querySelector('[data-kk-drop]').onclick=async e=>{
      const b=e.currentTarget;if(!confirm('Xoá cặp phiếu kiểm kê đang chờ duyệt? Các mã mới tạo từ file vẫn giữ.'))return;b.disabled=true;
      try{const next=structuredClone(c.getState()),ids=new Set(pending.docs.map(d=>d.id));next.inventoryDocs=next.inventoryDocs.filter(d=>!ids.has(d.id));await c.commit(next);c.render();draw()}
      catch(error){err.textContent=error.message;b.disabled=false}
    };
  };
  draw();
}
