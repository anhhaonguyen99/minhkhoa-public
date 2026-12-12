// Ô "Tháng" dạng danh sách chọn (thay ô gõ tháng: trên Safari / Firefox ô type="month" thành ô gõ chữ).
// Giá trị "yyyy-mm" như ô cũ; "" = khoảng ngày tự chọn. 24 tháng gần nhất, mới nhất trước.
const pad=n=>String(n).padStart(2,'0');
const lastDay=v=>{const [y,m]=v.split('-').map(Number);return `${v}-${pad(new Date(Date.UTC(y,m,0)).getUTCDate())}`};
const vnToday=()=>new Date(Date.now()+7*3600e3).toISOString().slice(0,10);
// Tháng đang xem: từ ngày 1 đến cuối tháng (hoặc đến hôm nay nếu là tháng này); khác thì "".
export function monthOf(from,to,today=vnToday()){
  if(!from||!to||!from.endsWith('-01')||from.slice(0,7)!==to.slice(0,7))return '';
  const v=from.slice(0,7);return to===lastDay(v)||(v===today.slice(0,7)&&to===today)?v:'';
}
export function monthSelect(attr,from,to,today=vnToday()){
  const cur=monthOf(from,to,today);let [y,m]=today.slice(0,7).split('-').map(Number);const opts=[];
  for(let i=0;i<24;i++){const v=`${y}-${pad(m)}`;opts.push(`<option value="${v}" ${v===cur?'selected':''}>Tháng ${m}/${y}${i===0?' (tháng này)':''}</option>`);if(--m===0){m=12;y--}}
  if(cur&&!opts.some(o=>o.includes(`value="${cur}"`)))opts.push(`<option value="${cur}" selected>Tháng ${Number(cur.slice(5))}/${cur.slice(0,4)}</option>`);
  return `<select ${attr} class="month-select"><option value="" ${cur?'':'selected'}>Tuỳ chọn ngày</option>${opts.join('')}</select>`;
}
// Khoảng ngày của tháng chọn: tháng này thì đến hôm nay, tháng trước đó thì đến cuối tháng.
export function monthPick(v,today=vnToday()){return [v+'-01',v===today.slice(0,7)?today:lastDay(v)]}
