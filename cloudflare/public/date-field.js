// Ô ngày luôn hiện kiểu Việt Nam: ngày/tháng/năm (dd/mm/yyyy), ngày giờ dd/mm/yyyy hh:mm, tháng mm/yyyy.
// Ô ngày gốc của trình duyệt (input type=date / datetime-local / month) hiện theo ngôn ngữ máy, nên máy
// để tiếng Anh sẽ ra tháng/ngày/năm. Ở đây giữ nguyên ô gốc (giá trị, lịch chọn ngày, gõ phím vẫn như cũ),
// chỉ làm chữ của ô trong suốt và đặt một dòng chữ định dạng VN đè lên. Bấm vào ô thì mở lịch chọn ngày.
// Tự áp dụng cho mọi ô ngày xuất hiện trên trang (MutationObserver), kể cả khi code gán .value.
const TYPES=new Set(['date','datetime-local','month']);
const pad=n=>String(n).padStart(2,'0');
export function vnDateText(type,v){
  v=String(v||'');if(!v)return '';
  if(type==='month'){const m=/^(\d{4})-(\d{2})$/.exec(v);return m?`${m[2]}/${m[1]}`:v}
  const m=/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(v);if(!m)return v;
  return `${m[3]}/${m[2]}/${m[1]}`+(type==='datetime-local'&&m[4]?` ${m[4]}:${m[5]}`:'');
}
const EMPTY={date:'dd/mm/yyyy','datetime-local':'dd/mm/yyyy --:--',month:'mm/yyyy'};

function enhance(input){
  if(input.dataset.vnDate||!TYPES.has(input.type)||!input.isConnected)return;
  input.dataset.vnDate='1';
  const cs=getComputedStyle(input),look={font:cs.font,color:cs.color,left:(parseFloat(cs.paddingLeft)+parseFloat(cs.borderLeftWidth))+'px'}; // đọc trước khi ô bị làm trong suốt
  const wrap=document.createElement('span');wrap.className='vn-date';
  input.parentNode.insertBefore(wrap,input);wrap.append(input);
  const text=document.createElement('span');text.className='vn-date-text';text.setAttribute('aria-hidden','true');wrap.append(text);
  text.style.font=look.font;text.style.color=look.color;text.style.left=look.left;
  const update=()=>{text.textContent=vnDateText(input.type,input.value)||EMPTY[input.type];wrap.classList.toggle('vn-date-empty',!input.value);wrap.classList.toggle('vn-date-disabled',input.disabled)};
  input._vnDate=update;
  input.addEventListener('input',update);input.addEventListener('change',update);
  input.addEventListener('click',()=>{if(!input.disabled&&!input.readOnly)try{input.showPicker()}catch{}});
  update();
}
function scan(root){
  if(root.nodeType!==1)return;
  if(root.matches?.('input'))enhance(root);
  root.querySelectorAll?.('input[type="date"],input[type="datetime-local"],input[type="month"]').forEach(enhance);
}

// Gán .value / .valueAsDate bằng code: cập nhật chữ hiển thị.
for(const prop of ['value','valueAsDate','valueAsNumber']){
  const d=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,prop);
  if(d?.set)Object.defineProperty(HTMLInputElement.prototype,prop,{...d,set(v){d.set.call(this,v);this._vnDate?.()}});
}
const start=()=>{scan(document.body);new MutationObserver(list=>{for(const r of list){for(const n of r.addedNodes)scan(n);if(r.type==='attributes')r.target._vnDate?.()}}).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['value','disabled']})};
if(typeof document!=='undefined'){if(document.body)start();else document.addEventListener('DOMContentLoaded',start)}
