// Trang Tổng quan đọc thêm kho lưu trữ (mk_archive).
// Sau khi chốt sổ, chứng từ đến ngày chốt rời khỏi dữ liệu của kho (còn lại số dư chuyển kỳ). Khi kỳ xem
// chạm vào thời gian đã chốt, trang dựng lại bản "như chưa chốt" của kho NGAY TRONG BỘ NHỚ (không ghi gì
// lên máy chủ) bằng chính hàm mở sổ applyReopen của chốt sổ: trả chứng từ lại, bỏ phiếu số dư chuyển kỳ,
// trả nợ đầu kỳ / tồn đầu kỳ / số dư quỹ. applyReopen tự đối chiếu số dư trước và sau, lệch thì báo lỗi.
// Nhờ vậy mọi số liệu của trang (bán hàng, công nợ, tồn kho, phải trả…) tính bằng đúng công thức cũ.
// Kỳ xem chỉ gồm thời gian SAU ngày chốt thì không đọc gì thêm (trường hợp thường gặp: hôm nay, tháng này).
import {applyReopen,closedThrough} from './period-close.js';

const PAGE=1000,WORKERS=4;
const periodCache=new Map();          // spaceId -> {at, promise}: danh sách kỳ (mk_periods)
const rowsCache=new Map();            // spaceId/periodId -> Promise<chứng từ>: kỳ đã chốt không đổi nên giữ cả phiên
const expandedCache=new WeakMap();    // dữ liệu kho -> Map(chuỗi kỳ -> Promise<kho đã dựng lại>)

// Kho có phần đã chốt nằm trong khoảng xem (từ ngày `from` trở đi) không.
export const needsArchive=(data,from)=>{const t=closedThrough(data);return !!t&&!!from&&from<=t};
// Các kỳ phải mở lại (mới nhất trước) để có đủ chứng từ từ ngày `from`.
export function chainFor(data,from){const out=[];for(let p=data?.periodClose;p&&p.periodId&&p.through>=from;p=p.previous)out.push(p);return out}

function periodsOf(c,spaceId){
  const hit=periodCache.get(spaceId);if(hit&&Date.now()-hit.at<60000)return hit.promise;
  const promise=Promise.resolve(c.archive.periods(spaceId));periodCache.set(spaceId,{at:Date.now(),promise});
  promise.catch(()=>periodCache.delete(spaceId));return promise;
}

// Tải mọi chứng từ của một kỳ: biết trước tổng số (info.counts) nên chia trang, tải vài trang cùng lúc.
function rowsOf(c,spaceId,period,progress){
  const key=spaceId+'/'+period.id,hit=rowsCache.get(key);if(hit)return hit;
  const total=Object.values(period.info?.counts||{}).reduce((n,x)=>n+Number(x||0),0);
  const promise=(async()=>{
    if(!(total>0))return c.archive.rows(spaceId,period.id,n=>progress?.(n,n));   // không rõ tổng: đọc tuần tự đến hết
    const pages=Math.ceil(total/PAGE),out=new Array(pages);let next=0,done=0;
    const work=async()=>{while(next<pages){const i=next++;out[i]=await c.archive.page(spaceId,period.id,i*PAGE,PAGE);done+=out[i].length;progress?.(done,total)}};
    await Promise.all(Array.from({length:Math.min(WORKERS,pages)},work));
    const rows=out.flat();
    if(rows.length!==total)throw Error(`Kho lưu trữ đọc được ${rows.length}/${total} chứng từ.`);
    return rows;
  })();
  rowsCache.set(key,promise);promise.catch(()=>rowsCache.delete(key));return promise;
}

// Bản của một kho "như chưa chốt" từ ngày `from`. Kho không dính phần đã chốt thì trả nguyên.
export function expandSpace(sp,from,c,progress){
  const chain=chainFor(sp.data,from);if(!chain.length)return Promise.resolve(sp);
  if(!c.archive?.page)return Promise.reject(Error('Không có quyền đọc kho lưu trữ.'));
  const key=chain.map(p=>p.periodId).join('>');
  let m=expandedCache.get(sp.data);if(!m){m=new Map();expandedCache.set(sp.data,m)}
  const hit=m.get(key);if(hit)return hit;
  const promise=(async()=>{
    const periods=await periodsOf(c,sp.id),s=structuredClone(sp.data);let docs=0;
    for(const pc of chain){
      const period=periods.find(x=>x.id===pc.periodId);
      if(!period||period.status!=='closed')throw Error(`${sp.name}: không thấy kỳ chốt đến ${pc.through} trong kho lưu trữ.`);
      const rows=await rowsOf(c,sp.id,period,(n,t)=>progress?.(sp,n,t));
      applyReopen(s,period,rows);docs+=rows.length;
    }
    return {...sp,data:s,archive:{docs,through:chain[0].through}};
  })();
  m.set(key,promise);promise.catch(()=>m.delete(key));return promise;
}

// Mọi kho cùng lúc (Promise.all: một kho lỗi thì cả lần đọc báo lỗi, không dùng số liệu thiếu).
export const expandSpaces=(spaces,from,c,progress)=>Promise.all(spaces.map(sp=>expandSpace(sp,from,c,progress)));

// Quên dữ liệu đã đọc (sau khi chốt sổ / mở sổ).
export function forgetArchive(){periodCache.clear();rowsCache.clear()}
