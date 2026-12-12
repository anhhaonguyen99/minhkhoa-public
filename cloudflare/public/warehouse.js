import {isPosted,ADJUSTMENT} from './approval.js';
import {LOOSE_STOCK} from './commerce-actions.js';
// Derive the pallet ledger from confirmed documents. Legacy issues without a
// pallet are assigned to the oldest available pallet, preserving old totals.
// Stock movements of every product, built in one pass over the documents and sorted once.
// Reused while state.inventoryDocs / state.orders are the same arrays with the same length and
// no document was changed in place since (markDataChanged(): after a saved document and after
// documents changed in another session were merged in).
const eventCache=new WeakMap();
let version=0;
export function markDataChanged(){version++}
export const dataVersion=()=>version;
// Thứ tự trong ngày giữ như cũ (nhập trước xuất, theo số phiếu). Dòng kiểm kê đứng cuối ngày, theo giờ kiểm kê;
// lúc tính, sổ trừ ngược các chứng từ cùng ngày lập sau giờ kiểm kê (xem palletLedger).
const isSet=e=>e.set!==undefined;
const byDate=(a,b)=>a.date.localeCompare(b.date)||(isSet(a)?1:0)-(isSet(b)?1:0)||(isSet(a)&&isSet(b)?(a.t<b.t?-1:a.t>b.t?1:0):0)||(a.type==='receipt'?0:1)-(b.type==='receipt'?0:1)||String(a.docNo).localeCompare(String(b.docNo));
const timeOf=(at,set)=>{const t=Date.parse(at||'');return Number.isNaN(t)?(set?Infinity:-Infinity):t};
// Dòng kiểm kê (phiếu cân đối có số thực tế countedQty): sổ kho đặt tồn pallet = countedQty tại giờ kiểm kê,
// số điều chỉnh tự tính lại theo tồn sổ ngay trước đó (quy tắc 04/12/2026).
export const countTarget=(doc,line)=>doc.reason===ADJUSTMENT&&line.countedQty!==undefined&&line.countedQty!==null&&line.palletCode&&!line.noPallet?Number(line.countedQty):undefined;
export function resetStockCache(state){if(state)eventCache.delete(state)}
function stockEvents(state){
  const docs=state.inventoryDocs||[],orders=state.orders||[],hit=eventCache.get(state);
  if(hit&&hit.v===version&&hit.docs===docs&&hit.orders===orders&&hit.nd===docs.length&&hit.no===orders.length)return hit.index;
  const index=new Map(),add=(pid,e)=>{let l=index.get(pid);if(!l){l=[];index.set(pid,l)}l.push(e)};
  for(const doc of docs){
    if(!isPosted(doc))continue;
    for(const line of doc.lines||[]){const set=countTarget(doc,line);add(line.productId,{date:doc.date,t:timeOf(doc.soldAt||doc.createdAt,set!==undefined),...(set!==undefined?{set}:{}),type:set!==undefined?'issue':doc.type,qty:Number(line.qty),palletCode:line.noPallet?LOOSE_STOCK:line.palletCode||'',id:doc.id,docNo:doc.docNo,reason:doc.reason||'',lineId:line.id,customerId:doc.customerId||'',party:doc.supplier||doc.party||'',at:doc.soldAt||doc.createdAt||'',price:line.unitCost??line.unitPrice??null,...(line.firstDate?{firstDate:line.firstDate}:{})})}
  }
  for(const order of orders)if(order.status!=='cancelled')for(const line of order.lines||[])add(line.productId,{date:order.date,t:timeOf(order.soldAt||order.createdAt),type:'sale',qty:Number(line.qty),palletCode:line.palletCode||'',id:order.id,docNo:order.orderNo,reason:'Bán hàng',lineId:line.id,customerId:order.customerId||'',at:order.soldAt||order.createdAt||'',price:line.unitPrice??null});
  for(const list of index.values())list.sort(byDate);
  eventCache.set(state,{v:version,docs,orders,nd:docs.length,no:orders.length,index});
  return index;
}
export function palletLedger(state, product, through='9999-12-31', excludeId='') {
  if(product?.trackStock===false)return {moves:[],balances:new Map(),firstDate:new Map()};
  const events=[];
  if(Number(product.openingStock)>0) events.push({date:'0000-01-01',t:-Infinity,type:'receipt',qty:Number(product.openingStock),palletCode:`${product.code}-TONDAU`,id:'opening',docNo:'Tồn đầu',reason:'Tồn đầu kỳ'});
  for(const e of stockEvents(state).get(product.id)||[])if(e.date<=through&&e.id!==excludeId)events.push(e);
  const balances=new Map(),firstDate=new Map(),moves=[];
  let day='',dayMoves=[]; // các dòng đã ghi trong ngày đang xét (để trừ ngược chứng từ lập sau giờ kiểm kê)
  const post=(event,code,qty)=>{const signed=event.type==='receipt'?qty:-qty;balances.set(code,(balances.get(code)||0)+signed);moves.push({...event,palletCode:code,qty});dayMoves.push({code,signed,t:event.t??-Infinity})};
  for(const event of events){
    if(event.date!==day){day=event.date;dayMoves=[]}
    if(event.set!==undefined){ // kiểm kê: tồn pallet tại giờ kiểm kê = số thực tế; phần chênh ghi là nhập / xuất
      const code=event.palletCode,later=dayMoves.reduce((n,m)=>m.code===code&&m.t>event.t?n+m.signed:n,0);
      const before=Math.round(((balances.get(code)||0)-later)*1000)/1000,d=Math.round((event.set-before)*1000)/1000;
      firstDate.set(code,firstDate.get(code)||event.firstDate||event.date);post({...event,type:d>=0?'receipt':'issue',counted:event.set,countBefore:before},code,Math.abs(d));continue;
    }
    if(!Number.isFinite(event.qty)||event.qty<=0)continue;
    if(event.type==='receipt') {firstDate.set(event.palletCode,firstDate.get(event.palletCode)||event.firstDate||event.date);post(event,event.palletCode,event.qty);continue;}
    if(event.palletCode) {firstDate.set(event.palletCode,firstDate.get(event.palletCode)||event.firstDate||event.date);post(event,event.palletCode,event.qty);continue;}
    let remaining=event.qty;
    for(const [code,balance] of balances) {if(remaining<=0)break;const used=Math.min(Math.max(0,balance),remaining);if(used){post(event,code,used);remaining-=used;}}
    if(remaining) {const code=`${product.code}-CHUAGAN`;firstDate.set(code,firstDate.get(code)||event.date);post(event,code,remaining);}
  }
  return {moves,balances,firstDate};
}

export function availablePallets(state,product,through,excludeId='') {
  const ledger=palletLedger(state,product,through,excludeId);
  return [...ledger.balances].map(([code,qty])=>({code,qty,date:ledger.firstDate.get(code)})).filter(x=>x.qty>0).sort((a,b)=>a.date.localeCompare(b.date)||a.code.localeCompare(b.code));
}

export function palletRows(state,product,date) {
  const {moves,firstDate}=palletLedger(state,product,date);
  return [...firstDate.keys()].map(code=>{
    const before=moves.filter(x=>x.palletCode===code&&x.date<date).reduce((s,x)=>s+(x.type==='receipt'?x.qty:-x.qty),0);
    const today=moves.filter(x=>x.palletCode===code&&x.date===date);
    const incoming=today.filter(x=>x.type==='receipt').reduce((s,x)=>s+x.qty,0);
    const outgoing=today.filter(x=>x.type!=='receipt').reduce((s,x)=>s+x.qty,0);
    return {code,opening:before,incoming,outgoing,closing:before+incoming-outgoing};
  }).sort((a,b)=>a.code.localeCompare(b.code));
}

export function checkPalletIssues(state,lines,date,excludeId='') {
  const used=new Map();
  for(const line of lines) {
    const product=state.products.find(p=>p.id===line.productId);
    if(product?.trackStock===false){if(!Number.isFinite(Number(line.qty))||Number(line.qty)<=0)return 'Số lượng phải lớn hơn 0.';continue;}
    if(!product||!line.palletCode||!Number.isFinite(Number(line.qty))||Number(line.qty)<=0) return 'Chọn mã hàng, mã pallet và nhập số lượng lớn hơn 0.';
    const key=`${line.productId}|${line.palletCode}`;
    const available=availablePallets(state,product,date,excludeId).find(p=>p.code===line.palletCode)?.qty||0;
    const total=(used.get(key)||0)+Number(line.qty);
    if(total>available) return `Pallet ${line.palletCode} chỉ còn ${available} ${product.unit}.`;
    used.set(key,total);
  }
  return '';
}

// Tồn sổ của một pallet ngay trước một chứng từ (VD giờ kiểm kê): tồn cuối ngày (không tính chính phiếu)
// trừ ngược các dòng cùng ngày ghi sau giờ đó — cùng cách sổ kho tính dòng kiểm kê.
export function countedBalance(state,product,doc,palletCode){
  const T=timeOf(doc.soldAt||doc.createdAt,true),led=palletLedger(state,product,doc.date,doc.id);
  let n=led.balances.get(palletCode)||0;
  for(const m of led.moves)if(m.date===doc.date&&m.palletCode===palletCode&&(m.t??-Infinity)>T)n-=m.type==='receipt'?m.qty:-m.qty;
  return Math.round(n*1000)/1000;
}

// Thứ tự hiển thị thẻ kho: theo ngày rồi theo giờ lập chứng từ (sổ kho tính tồn vẫn theo thứ tự riêng:
// trong ngày nhập trước xuất). Chứng từ không có giờ giữ thứ tự sổ, đứng đầu ngày.
export function chronological(moves){
  const tv=m=>Number.isFinite(m.t)?m.t:m.t===Infinity?8.64e15:-8.64e15;
  return moves.map((m,i)=>({m,i})).sort((a,b)=>a.m.date.localeCompare(b.m.date)||tv(a.m)-tv(b.m)||a.i-b.i).map(x=>x.m);
}
