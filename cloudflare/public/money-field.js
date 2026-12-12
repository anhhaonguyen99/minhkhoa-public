// Ô nhập tiền có dấu ngăn cách nghìn, triệu, tỉ (1.023.000) ngay khi gõ.
// Đánh dấu ô bằng thuộc tính data-money (input type="text" inputmode="numeric"); số âm chỉ
// nhận ở ô có data-money="signed". Đọc giá trị bằng parseMoney (bỏ dấu chấm).

// "1023000" -> "1.023.000" (giữ dấu trừ ở đầu nếu có); chữ và ký tự khác bị bỏ.
export function groupDigits(text,signed=false){
  const s=String(text??''),neg=signed&&/^\s*[-−]/.test(s),digits=s.replace(/\D/g,'').replace(/^0+(?=\d)/,'');
  return (neg?'-':'')+digits.replace(/\B(?=(\d{3})+(?!\d))/g,'.');
}

// Giá trị số của ô tiền: '' -> empty (mặc định 0); không hợp lệ -> NaN.
export function parseMoney(value,{signed=false,empty=0}={}){
  const raw=String(value??'').trim().replace(/[₫đ\s]/g,'').replace(/^−/,'-');
  if(raw===''||raw==='-')return empty;
  const neg=raw.startsWith('-'),body=neg?raw.slice(1):raw;
  if((neg&&!signed)||!/^(\d+|\d{1,3}(\.\d{3})+)$/.test(body))return NaN;
  const n=Number(body.replace(/\./g,''));
  return neg?-n:n;
}

export const moneyValue=n=>n===''||n===null||n===undefined||!Number.isFinite(Number(n))?String(n??''):groupDigits(String(Math.round(Number(n))),true);

// Định dạng lại ô đang gõ, giữ con trỏ sau đúng chữ số đang đứng.
export function formatMoneyField(el){
  const signed=el.dataset.money==='signed',old=el.value,pos=el.selectionStart??old.length;
  const digitsBefore=old.slice(0,pos).replace(/\D/g,'').replace(/^0+(?=\d)/,'').length;
  const next=groupDigits(old,signed);if(next===old)return;
  el.value=next;
  let caret=next.startsWith('-')?1:0;
  for(let seen=0;caret<next.length&&seen<digitsBefore;caret++)if(/\d/.test(next[caret]))seen++;
  try{if(document.activeElement===el)el.setSelectionRange(caret,caret)}catch{}
}

// Một bộ nghe chung (pha capture: chạy trước oninput của từng ô, nên ô luôn thấy giá trị đã định dạng).
if(typeof document!=='undefined'&&!globalThis.__mkMoneyField){
  globalThis.__mkMoneyField=true;
  document.addEventListener('input',e=>{const el=e.target;if(el?.tagName==='INPUT'&&el.dataset?.money!==undefined)formatMoneyField(el)},true);
}

// Chuỗi số không dấu chấm ("-1.500.000" -> "-1500000") cho code cũ đọc bằng Number(); sai mẫu thì giữ nguyên để báo lỗi.
export const plainMoney=v=>{const n=parseMoney(v,{signed:true,empty:''});return Number.isNaN(n)?String(v??'').trim():String(n)};

// Ô số lượng (input type=number): lăn chuột khi con trỏ đang ở trong ô không được đổi số.
if(typeof document!=='undefined'&&!globalThis.__mkNoWheel){
  globalThis.__mkNoWheel=true;
  document.addEventListener('wheel',e=>{const el=e.target;if(el?.tagName==='INPUT'&&el.type==='number'&&document.activeElement===el)el.blur()},{passive:true,capture:true});
}
