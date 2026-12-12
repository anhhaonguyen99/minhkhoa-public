// Mọi nút "Xuất Excel" của app đều gọi XLSX.writeFile. Module này bọc hàm đó: trước khi tải file,
// mở popup cho đặt lại tên file, tiêu đề, khoảng thời gian (khi bảng có cột ngày), chọn trang tính / cột,
// rồi xuất theo mẫu có định dạng giống Sổ quỹ (tiêu đề lớn, dòng kho · kỳ · giờ xuất, hàng tiêu đề nền xanh,
// kẻ ô, số có dấu phân cách, dòng Tổng cộng). Bỏ chọn "Định dạng đẹp" để ra file trơn (VD file mẫu để nhập lại).
import {modal} from './compact-ui.js';
import {loadStyledXlsx,ST} from './cash-export.js';

const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=n=>new Intl.NumberFormat('vi-VN').format(n);
const dmy=s=>s?`${s.slice(8,10)}/${s.slice(5,7)}/${s.slice(0,4)}`:'';
const pad=n=>String(n).padStart(2,'0');
const text=c=>c==null?'':String(c.w??c.v??'').trim();

// Ngày (yyyy-mm-dd) của một ô: ô kiểu ngày, số có định dạng ngày, hoặc chữ dd/mm/yyyy | yyyy-mm-dd.
function dateOf(X,c){
  if(!c||c.v===''||c.v==null)return '';
  if(c.t==='d'){const d=new Date(c.v);return Number.isNaN(+d)?'':`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`}
  if(c.t==='n'&&c.z&&/y/i.test(String(c.z))&&/d/i.test(String(c.z))){const p=X.SSF.parse_date_code(c.v);return p?`${p.y}-${pad(p.m)}-${pad(p.d)}`:''}
  const s=String(c.v);let m=s.match(/^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/);if(m)return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
  m=s.match(/^\s*(\d{4})-(\d{2})-(\d{2})/);return m?`${m[1]}-${m[2]}-${m[3]}`:'';
}
// Lưới ô của một trang tính + vị trí hàng tiêu đề cột (hàng đầu tiên đủ nhiều ô có chữ) + cột ngày.
function analyse(X,name,ws){
  const ref=ws['!ref']?X.utils.decode_range(ws['!ref']):{s:{r:0,c:0},e:{r:-1,c:-1}},grid=[];
  for(let r=ref.s.r;r<=ref.e.r;r++){const row=[];for(let c=ref.s.c;c<=ref.e.c;c++)row.push(ws[X.utils.encode_cell({r,c})]||null);if(row.some(x=>text(x)))grid.push(row)}
  const width=Math.max(0,...grid.map(r=>r.filter(x=>text(x)).length));
  let hi=grid.findIndex(r=>r.filter(x=>text(x)).length>=Math.max(2,Math.ceil(width*.6)));if(hi<0)hi=0;
  const head=(grid[hi]||[]).map((x,i)=>text(x)||`Cột ${i+1}`),blankHead=(grid[hi]||[]).map(x=>!text(x)),data=grid.slice(hi+1);
  let dateCol=-1;
  head.forEach((h,i)=>{if(dateCol>=0||!/ngày|thời gian|date/i.test(h))return;const vals=data.map(r=>r[i]).filter(x=>text(x));if(vals.length&&vals.filter(x=>dateOf(X,x)).length>=vals.length*.5)dateCol=i});
  const dates=dateCol<0?[]:data.map(r=>dateOf(X,r[dateCol])).filter(Boolean).sort();
  return {name,ws,grid,pre:grid.slice(0,hi),head,blankHead,data,dateCol,min:dates[0]||'',max:dates.at(-1)||''};
}
const isNum=c=>c&&c.t==='n'&&!(c.z&&/[dmy]/i.test(String(c.z)));
// Cột được cộng ở dòng Tổng cộng: cột số có tên kiểu tiền / số lượng (không cộng đơn giá, tồn luỹ kế, %).
const summable=h=>/tiền|doanh|số lượng|^sl\b|\bsl$|nợ|thu|chi|nhập|xuất|giá trị|lãi|lỗ|giảm|chiết khấu|phải trả|đã trả|còn|tổng/i.test(h)&&!/đơn giá|giá bán|giá nhập|giá vốn\s*$|tồn|%|tỷ|mã|số hđ|số phiếu|số chứng/i.test(h);

function styledSheet(SX,s,{title,sub,keep,from,to}){
  const cols=s.head.map((_,i)=>i).filter(i=>keep[i]),n=cols.length;
  const rows=s.data.filter(r=>{if(s.dateCol<0||(!from&&!to))return true;const d=dateOf(SX,r[s.dateCol]);return !d||((!from||d>=from)&&(!to||d<=to))});
  if(typeof sub==='function')sub=sub(rows.length);
  const money=cols.map(i=>rows.some(r=>isNum(r[i]))&&rows.filter(r=>text(r[i])).every(r=>isNum(r[i])||!text(r[i])));
  const cellOf=(c,j)=>{if(!c)return {v:'',t:'s',s:ST.cell};const o={v:c.v,t:c.t==='d'?'s':c.t,s:money[j]?ST.money:ST.cell};
    if(c.t==='d'||(c.t==='n'&&c.z&&/[dmy]/i.test(String(c.z)))){o.v=c.w||text(c);o.t='s';o.s=ST.cell}
    else if(money[j]&&c.t==='n'&&!Number.isInteger(c.v))o.s={...ST.money,numFmt:'#,##0.###;-#,##0.###;""'};
    return o};
  const blank=k=>Array(n-1).fill({v:'',t:'s',s:k});
  const aoa=[[{v:title,t:'s',s:ST.title},...blank(ST.title)],[{v:sub,t:'s',s:ST.sub},...blank(ST.sub)]];
  const merges=[{s:{r:0,c:0},e:{r:0,c:n-1}},{s:{r:1,c:0},e:{r:1,c:n-1}}];
  for(const p of s.pre){const t=p.map(text).filter(Boolean).join(' · ');if(t&&t!==title&&!/^tổng/i.test(t)){merges.push({s:{r:aoa.length,c:0},e:{r:aoa.length,c:n-1}});aoa.push([{v:t,t:'s',s:ST.sub},...blank(ST.sub)])}}
  aoa.push([]);const hr=aoa.length;
  aoa.push(cols.map(i=>({v:s.head[i],t:'s',s:ST.head})));
  for(const r of rows)aoa.push(cols.map((i,j)=>cellOf(r[i],j)));
  const hasTotal=rows.some(r=>/^tổng/i.test(text(r[cols[0]])||text(r[0])));
  const sums=cols.map((i,j)=>money[j]&&summable(s.head[i])?rows.reduce((t,r)=>t+(isNum(r[i])?Number(r[i].v):0),0):null);
  if(!hasTotal&&rows.length&&sums.some(v=>v!==null)){const first=sums.findIndex(v=>v!==null),r=aoa.length;
    aoa.push(cols.map((_,j)=>j===0?{v:'Tổng cộng',t:'s',s:ST.sumLabel}:sums[j]!==null?{v:Math.round(sums[j]*1000)/1000,t:'n',s:ST.sumMoney}:{v:'',t:'s',s:ST.blank}));
    if(first>1)merges.push({s:{r,c:0},e:{r,c:first-1}})}
  const ws=SX.utils.aoa_to_sheet(aoa);ws['!merges']=merges;
  ws['!cols']=cols.map((i,j)=>{const w=Math.max(String(s.head[i]).length+2,...rows.slice(0,500).map(r=>{const c=r[i];return c?(money[j]&&c.t==='n'?fmt(c.v).length+2:text(c).length+1):0}));return {wch:Math.min(48,Math.max(8,w))}});
  ws['!rows']=Object.assign([],{0:{hpt:26},1:{hpt:16},[hr]:{hpt:30}});
  if(rows.length)ws['!autofilter']={ref:SX.utils.encode_range({s:{r:hr,c:0},e:{r:hr+rows.length,c:n-1}})};
  return {ws,count:rows.length};
}
function plainSheet(X,s,{keep,from,to}){
  const cols=s.head.map((_,i)=>i).filter(i=>keep[i]);
  const rows=s.data.filter(r=>{if(s.dateCol<0||(!from&&!to))return true;const d=dateOf(X,r[s.dateCol]);return !d||((!from||d>=from)&&(!to||d<=to))});
  return X.utils.aoa_to_sheet([...s.pre.map(r=>cols.map(i=>r[i]?.v??'')),cols.map(i=>s.head[i]),...rows.map(r=>cols.map(i=>{const c=r[i];if(!c)return '';if(c.t==='n'&&c.z&&/[dmy]/i.test(String(c.z)))return c.w||text(c);return c.v}))]);
}
// Tiêu đề mặc định: tiêu đề cửa sổ đang mở trên cùng, không thì tiêu đề trang.
function pageTitle(){const dlg=[...document.querySelectorAll('.commerce-overlay .commerce-dialog header h2, .modal:not(.hidden) h2')].at(-1);return (dlg?.textContent||document.querySelector('#app h1')?.textContent||'Báo cáo').trim()}
function spaceName(){const t=document.querySelector('#app .page-head p')?.textContent||'';return t.split('·')[0].trim()}

export function confirmExport(X,original,book,file,opts){
  const sheets=book.SheetNames.map(name=>analyse(X,name,book.Sheets[name]));
  const dated=sheets.filter(s=>s.dateCol>=0),min=dated.map(s=>s.min).filter(Boolean).sort()[0]||'',max=dated.map(s=>s.max).filter(Boolean).sort().at(-1)||'';
  const plainDefault=/^(mau|giavon|danhsachchitietnhaphang)/i.test(String(file||''));
  const title=pageTitle(),space=spaceName();
  const m=modal('Xuất Excel');m.root.querySelector('.commerce-dialog')?.classList.add('export-confirm');
  m.body.innerHTML=`<form><div class="form-grid"><label>Tên file<input name="file" value="${esc(String(file||'du-lieu.xlsx').replace(/\.xlsx$/i,''))}" required></label>
    <label>Tiêu đề trong file<input name="title" value="${esc(title.toUpperCase())}"></label></div>
    ${dated.length?`<div class="form-grid export-range"><label>Từ ngày<input type="date" name="from" value="${min}" min="${min}" max="${max}"></label><label>Đến ngày<input type="date" name="to" value="${max}" min="${min}" max="${max}"></label></div><p class="muted export-range-note">Dữ liệu đang có từ ${dmy(min)} đến ${dmy(max)} (theo cột “${esc(dated[0].head[dated[0].dateCol])}”). Thu hẹp khoảng để chỉ xuất các dòng trong kỳ; muốn lấy kỳ rộng hơn thì đổi khoảng ngày trên trang rồi xuất lại.</p>`:''}
    <label class="export-pretty"><input type="checkbox" name="pretty" ${plainDefault?'':'checked'}> Định dạng đẹp (tiêu đề, kho · kỳ · giờ xuất, kẻ ô, dòng tổng) <small class="muted">— bỏ chọn nếu cần nhập lại file vào app</small></label>
    ${sheets.map((s,si)=>`<fieldset class="export-sheet"><legend><label><input type="checkbox" data-sheet="${si}" checked> ${esc(s.name)}</label> <small>${fmt(s.data.length)} dòng</small></legend>
      <div class="export-cols">${s.head.map((h,ci)=>`<label><input type="checkbox" data-col="${si}:${ci}" ${s.blankHead[ci]?'':'checked'}> ${esc(h)}</label>`).join('')}</div>
      <p><button type="button" class="link-btn" data-all="${si}">Chọn hết</button> · <button type="button" class="link-btn" data-none="${si}">Bỏ hết</button></p></fieldset>`).join('')}
    <p class="cloud-error" data-error role="alert"></p><div class="modal-actions"><button type="button" class="btn outline" data-close>Huỷ</button><button class="btn primary" type="submit">Xác nhận xuất Excel</button></div></form>`;
  const form=m.body.querySelector('form');m.body.querySelector('[data-close]').onclick=m.close;
  m.body.querySelectorAll('[data-all],[data-none]').forEach(b=>b.onclick=()=>{const si=b.dataset.all??b.dataset.none;m.body.querySelectorAll(`[data-col^="${si}:"]`).forEach(x=>x.checked=b.dataset.all!==undefined)});
  form.onsubmit=async e=>{e.preventDefault();const submit=form.querySelector('[type=submit]');
    try{
      const f=new FormData(form),name=String(f.get('file')||'').trim().replace(/[\\/:*?"<>|]+/g,'-');if(!name)throw Error('Nhập tên file.');
      const from=String(f.get('from')||''),to=String(f.get('to')||''),pretty=!!f.get('pretty');if(from&&to&&from>to)throw Error('Khoảng ngày không hợp lệ.');
      const picked=sheets.map((s,si)=>{if(!m.body.querySelector(`[data-sheet="${si}"]`).checked)return null;
        const keep=s.head.map((_,ci)=>m.body.querySelector(`[data-col="${si}:${ci}"]`).checked);
        if(!keep.some(Boolean))throw Error(`Trang "${s.name}": chọn ít nhất một cột.`);return {s,keep}}).filter(Boolean);
      if(!picked.length)throw Error('Chọn ít nhất một trang tính.');
      const now=new Date(),stamp=`${pad(now.getDate())}/${pad(now.getMonth()+1)}/${now.getFullYear()} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
      if(!pretty){const out=X.utils.book_new();for(const {s,keep} of picked)X.utils.book_append_sheet(out,s.dateCol<0&&keep.every(Boolean)?s.ws:plainSheet(X,s,{keep,from:s.dateCol<0?'':from,to:s.dateCol<0?'':to}),s.name);original.call(X,out,name+'.xlsx',opts);m.close();return}
      submit.disabled=true;submit.textContent='Đang tạo file…';
      const SX=await loadStyledXlsx(),out=SX.utils.book_new(),userTitle=String(f.get('title')||'').trim()||title.toUpperCase();
      for(const {s,keep} of picked){const range=s.dateCol>=0&&(from||to)?`Từ ${dmy(from||s.min)} đến ${dmy(to||s.max)}`:'';
        const {ws}=styledSheet(SX,s,{title:picked.length>1&&s.name&&!/^sheet\d*$/i.test(s.name)?`${userTitle} · ${s.name.toUpperCase()}`:userTitle,sub:count=>['MINH KHOA'+(space?' · '+space:''),range,`${fmt(count)} dòng`,`Xuất lúc ${stamp}`].filter(Boolean).join(' · '),keep,from:s.dateCol<0?'':from,to:s.dateCol<0?'':to});
        SX.utils.book_append_sheet(out,ws,s.name)}
      SX.writeFile(out,name+'.xlsx',opts);m.close();
    }catch(err){submit.disabled=false;submit.textContent='Xác nhận xuất Excel';m.body.querySelector('[data-error]').textContent=err.message}};
}

// Bọc XLSX.writeFile khi thư viện (tải không đồng bộ) sẵn sàng.
export function installExportConfirm(){
  const wrap=()=>{const X=window.XLSX;if(!X?.writeFile||X.writeFile.__confirm)return !!X?.writeFile;const original=X.writeFile;
    const w=(book,file,opts)=>confirmExport(X,original,book,file,opts);w.__confirm=true;X.writeFile=w;return true};
  if(wrap())return;let n=0;const t=setInterval(()=>{if(wrap()||++n>240)clearInterval(t)},500);
}
