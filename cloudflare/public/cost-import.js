// Giá vốn nhập tay từ file Excel (trang Hạch toán kinh doanh, chỉ admin).
// Lưu ở sổ chung: costPrices = [{id, batch, kho, productId, code, name, cost, from, to, createdAt, by}],
// from / to là thời điểm (giờ VN, "yyyy-mm-ddThh:mm:00+07:00"); to rỗng = không giới hạn.
// Hạch toán dùng giá vốn nhập tay cho hoá đơn / phiếu trả có thời gian nằm trong khoảng áp dụng
// (lô nhập sau cùng được ưu tiên); ngoài khoảng đó vẫn dùng giá nhập bình quân.
import {modal} from './compact-ui.js';
import {esc} from './workspace-redesign.js';
import {COMMON} from './common-book.js';
import {KHO_LABEL} from './kho-tag.js';

const NF=new Intl.NumberFormat('vi-VN'),fmt=n=>NF.format(Math.round(Number(n||0)));
const fold=s=>String(s??'').normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/đ/gi,'d').toLowerCase().replace(/\s+/g,' ').trim();
const HEAD=['Kho','Mã hàng','Tên hàng','ĐVT','Loại hàng','Giá vốn'];
const khoId=v=>{const f=fold(v);if(!f)return '';for(const [id,label] of Object.entries(KHO_LABEL))if(f===fold(label)||f===id||f===fold(label.replace(/^Kho /,'')))return id;return null};
const showTime=s=>s?`${s.slice(8,10)}/${s.slice(5,7)}/${s.slice(0,4)} ${s.slice(11,16)}`:'không giới hạn';

// Bảng tra giá vốn nhập tay: (kho, mã hàng id, thời điểm ms) -> giá, hoặc undefined.
export function manualCostLookup(spaces){
  const map=new Map();
  for(const sp of spaces)for(const x of sp.data?.costPrices||[]){
    const k=x.kho+'|'+x.productId;let l=map.get(k);if(!l)map.set(k,l=[]);
    l.push({from:Date.parse(x.from)||-Infinity,to:x.to?Date.parse(x.to):Infinity,cost:Number(x.cost),at:String(x.createdAt||'')});
  }
  for(const l of map.values())l.sort((a,b)=>b.at.localeCompare(a.at));
  return (kho,pid,ms)=>{const l=map.get(kho+'|'+pid);if(!l||Number.isNaN(ms))return undefined;for(const x of l)if(ms>=x.from&&ms<=x.to)return x.cost;return undefined};
}

// File mẫu: mọi mã hàng / dịch vụ của các kho, cột Giá vốn điền sẵn giá đang dùng (nếu có).
// withCost=false: chỉ danh sách hàng hoá / dịch vụ, cột Giá vốn để trống.
export function downloadCostTemplate(spaces,current=()=>undefined,withCost=true){
  if(!window.XLSX)throw Error('Chưa tải được bộ xuất Excel. Kiểm tra mạng rồi thử lại.');
  const rows=[];
  for(const sp of spaces){if(!KHO_LABEL[sp.id])continue;
    for(const p of sp.data?.products||[]){if(p.deleted)continue;const v=withCost?current(sp.id,p.id):undefined;rows.push([KHO_LABEL[sp.id],p.code||'',p.printName||p.name||'',p.unit||'',p.trackStock===false||p.kind==='service'?'Dịch vụ':'Hàng hoá',v===undefined?'':Math.round(v)])}}
  const ws=window.XLSX.utils.aoa_to_sheet([HEAD,...rows]);ws['!cols']=[12,16,34,8,12,14].map(wch=>({wch}));
  const book=window.XLSX.utils.book_new();window.XLSX.utils.book_append_sheet(book,ws,'Gia von');
  window.XLSX.writeFile(book,withCost?'GiaVonHienTai.xlsx':'MauGiaVon.xlsx');
}

// Đọc file: trả về {items:[{kho, productId, code, name, cost}], errors:[…]}.
export function readCostFile(buffer,spaces){
  const book=window.XLSX.read(buffer,{type:'array'}),sheet=book.Sheets[book.SheetNames[0]],aoa=window.XLSX.utils.sheet_to_json(sheet,{header:1,defval:''});
  const h=aoa.findIndex(r=>r.some(v=>fold(v)==='ma hang')&&r.some(v=>fold(v)==='gia von'));
  if(h<0)throw Error('File không đúng mẫu (cần cột Mã hàng và Giá vốn). Tải file mẫu để điền.');
  const col=name=>aoa[h].findIndex(v=>fold(v)===fold(name)),ck=col('Kho'),cc=col('Mã hàng'),cv=col('Giá vốn');
  const byKho=new Map(spaces.filter(sp=>KHO_LABEL[sp.id]).map(sp=>[sp.id,new Map((sp.data?.products||[]).filter(p=>!p.deleted).map(p=>[fold(p.code),p]))]));
  const items=[],errors=[];
  aoa.slice(h+1).forEach((r,n)=>{
    const line=h+n+2,code=String(r[cc]??'').trim(),raw=r[cv];if(!code)return;
    if(raw===''||raw===null||raw===undefined)return; // để trống = không đổi
    const cost=typeof raw==='number'?raw:Number(String(raw).replace(/[.\s₫]/g,'').replace(',','.'));
    if(!Number.isFinite(cost)||cost<0)return errors.push(`Dòng ${line} (${code}): giá vốn "${raw}" không hợp lệ.`);
    const k=ck<0?'':khoId(r[ck]);if(k===null)return errors.push(`Dòng ${line} (${code}): không rõ kho "${r[ck]}".`);
    const hits=[...byKho].filter(([id])=>!k||id===k).map(([id,m])=>[id,m.get(fold(code))]).filter(([,p])=>p);
    if(!hits.length)return errors.push(`Dòng ${line}: không tìm thấy mã hàng ${code}${k?' ở '+KHO_LABEL[k]:''}.`);
    for(const [id,p] of hits)items.push({kho:id,productId:p.id,code:p.code,name:p.printName||p.name||'',cost:Math.round(cost*100)/100});
  });
  return {items,errors};
}

// Mở hộp nhập giá vốn. c: {now, updateSpace, toast, username}; spaces: dữ liệu các kho; done() sau khi lưu.
export function openCostImport(c,spaces,done){
  const m=modal('Nhập giá vốn từ Excel');let parsed=null;
  const today=c.now(),start=today.slice(0,8)+'01T00:00';
  const draw=()=>{
    const list=[...new Map((spaces.find(s=>s.id===COMMON)?.data?.costPrices||[]).map(x=>[x.batch,x])).values()].sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
    const count=b=>(spaces.find(s=>s.id===COMMON)?.data?.costPrices||[]).filter(x=>x.batch===b).length;
    m.body.innerHTML=`<form class="cost-import"><p class="muted">Bấm <b>Xuất file Excel</b>: chọn lấy dữ liệu hiện tại (đủ hàng hoá, dịch vụ của các kho kèm giá vốn đang dùng) hoặc file mẫu trống; sửa cột Giá vốn rồi chọn file. Ô giá vốn để trống = không đổi. Giá vốn nhập tay áp dụng cho hoá đơn bán / phiếu trả có thời gian trong khoảng dưới đây; ngoài khoảng vẫn dùng giá nhập bình quân.</p>
      <div class="form-grid"><label>Áp dụng từ (giờ, ngày)<input type="datetime-local" name="from" value="${esc(start)}" required></label><label>Đến (giờ, ngày)<input type="datetime-local" name="to" placeholder="Bỏ trống = không giới hạn"><small class="muted">Bỏ trống = áp dụng đến khi nhập giá mới</small></label>
      <label>File Excel<input type="file" name="file" accept=".xlsx,.xls" required></label></div>
      <div data-preview></div><p class="cloud-error" data-error role="alert"></p>
      <div class="modal-actions"><span class="cost-export"><button type="button" class="btn outline" data-template>Xuất file Excel ▾</button><span class="cost-export-menu" hidden><button type="button" data-template-kind="cur"><b>Lấy dữ liệu hiện tại</b><small>Danh sách hàng hoá, dịch vụ + giá vốn đang dùng. Giữ nguyên hoặc sửa giá rồi nhập lại.</small></button><button type="button" data-template-kind="blank"><b>File mẫu trống</b><small>Chỉ danh sách hàng hoá, dịch vụ; cột Giá vốn để trống.</small></button></span></span><button type="button" class="btn outline" data-close>Đóng</button><button class="btn primary" type="submit" disabled>Lưu giá vốn</button></div></form>
      ${list.length?`<h3 class="acct-h">Các lần đã nhập</h3><div class="commerce-table"><table class="data-table"><thead><tr><th>Nhập lúc</th><th>Áp dụng</th><th class="money">Số mã</th><th></th></tr></thead><tbody>${list.map(x=>`<tr><td>${esc(new Date(x.createdAt).toLocaleString('vi-VN'))}${x.by?' · '+esc(x.by):''}</td><td>${esc(showTime(x.from))} → ${esc(showTime(x.to))}</td><td class="money">${count(x.batch)}</td><td><button type="button" class="btn outline mini danger" data-del-batch="${esc(x.batch)}">Xoá lần nhập</button></td></tr>`).join('')}</tbody></table></div>`:''}`;
    const form=m.body.querySelector('form'),err=form.querySelector('[data-error]'),save=form.querySelector('[type=submit]');
    form.querySelector('[data-close]').onclick=m.close;
    const menu=form.querySelector('.cost-export-menu');form.querySelector('[data-template]').onclick=()=>{menu.hidden=!menu.hidden};
    form.querySelectorAll('[data-template-kind]').forEach(b=>b.onclick=()=>{menu.hidden=true;try{downloadCostTemplate(spaces,c.currentCost,b.dataset.templateKind==='cur')}catch(e){err.textContent=e.message}});
    form.elements.file.onchange=async()=>{
      parsed=null;save.disabled=true;err.textContent='';const f=form.elements.file.files?.[0];if(!f)return;
      try{if(!window.XLSX)throw Error('Chưa tải được bộ đọc Excel. Kiểm tra mạng rồi thử lại.');parsed=readCostFile(await f.arrayBuffer(),spaces)}catch(e){err.textContent=e.message;return}
      form.querySelector('[data-preview]').innerHTML=`<p><b>${fmt(parsed.items.length)}</b> mã hàng có giá vốn sẽ lưu.${parsed.errors.length?` <span class="cloud-error">${fmt(parsed.errors.length)} dòng lỗi (bỏ qua):</span>`:''}</p>${parsed.errors.length?`<ul class="cost-errors">${parsed.errors.slice(0,20).map(x=>`<li>${esc(x)}</li>`).join('')}${parsed.errors.length>20?'<li>…</li>':''}</ul>`:''}
        <div class="commerce-table cost-preview"><table class="data-table"><thead><tr><th>Kho</th><th>Mã hàng</th><th>Tên hàng</th><th class="money">Giá vốn</th></tr></thead><tbody>${parsed.items.slice(0,200).map(x=>`<tr><td>${esc(KHO_LABEL[x.kho])}</td><td>${esc(x.code)}</td><td>${esc(x.name)}</td><td class="money">${fmt(x.cost)}</td></tr>`).join('')}</tbody></table></div>`;
      save.disabled=!parsed.items.length;
    };
    form.onsubmit=async e=>{e.preventDefault();if(!parsed?.items.length||save.disabled)return;
      const from=form.elements.from.value,to=form.elements.to.value;
      if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(from))return err.textContent='Chọn thời điểm bắt đầu áp dụng.';
      if(to&&to<=from)return err.textContent='Thời điểm kết thúc phải sau thời điểm bắt đầu.';
      save.disabled=true;
      try{const batch='cost-'+Date.now().toString(36),at=new Date().toISOString(),F=from+':00+07:00',T=to?to+':00+07:00':'';
        const {data}=await c.updateSpace(COMMON,next=>{next.costPrices??=[];parsed.items.forEach((x,i)=>next.costPrices.push({id:batch+'-'+i,batch,...x,from:F,to:T,createdAt:at,by:c.username||''}));return parsed.items.length});
        const sp=spaces.find(s=>s.id===COMMON);if(sp)sp.data=data;c.toast?.(`Đã lưu giá vốn ${fmt(parsed.items.length)} mã hàng`);parsed=null;done?.();draw();
      }catch(x){err.textContent=x.message;save.disabled=false}};
    m.body.querySelectorAll('[data-del-batch]').forEach(b=>b.onclick=async()=>{
      if(!confirm('Xoá lần nhập giá vốn này? Hạch toán quay lại dùng giá nhập bình quân cho các mã đó trong khoảng thời gian này.'))return;b.disabled=true;
      try{const id=b.dataset.delBatch,{data}=await c.updateSpace(COMMON,next=>{next.costPrices=(next.costPrices||[]).filter(x=>x.batch!==id)});const sp=spaces.find(s=>s.id===COMMON);if(sp)sp.data=data;done?.();draw()}
      catch(x){c.toast?.(x.message);b.disabled=false}});
  };
  draw();
}
