import {palletLedger} from './warehouse.js';
import {validateReturns} from './commerce-actions.js';
import {allocateConcurrentNumbers} from './document-sequence.js';
import {pause} from './sync-network.js';

export const equal=(a,b)=>{
  if(a===b)return true;
  if(a===null||b===null||typeof a!=='object'||typeof b!=='object')return false;
  if(Array.isArray(a)!==Array.isArray(b))return false;
  const keys=Object.keys(a);return keys.length===Object.keys(b).length&&keys.every(key=>Object.hasOwn(b,key)&&equal(a[key],b[key]));
};
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const keyed=x=>Array.isArray(x)&&x.every(v=>object(v)&&typeof v.id==='string');

// Rebase only independent edits. Never pick a winner for an overlapping edit.
export function mergeState(base,local,remote,path='dữ liệu'){
  if(equal(local,base))return structuredClone(remote);
  if(equal(remote,base)||equal(local,remote))return structuredClone(local);
  // The selected tab is a per-user UI preference, not an order field.
  if(['dữ liệu/activeDraftId','dữ liệu/activePurchaseId'].includes(path))return structuredClone(local);
  // updatedAt only records when a draft was touched. It is not business data:
  // independent edits to the same draft must not fail solely on this field.
  if(path.startsWith('dữ liệu/drafts/')&&path.endsWith('/updatedAt')&&
     [local,remote].every(value=>typeof value==='string'&&!Number.isNaN(Date.parse(value)))){
    return Date.parse(local)>=Date.parse(remote)?local:remote;
  }
  if((base===undefined||keyed(base))&&keyed(local)&&keyed(remote)){
    const maps=[base||[],local,remote].map(rows=>new Map(rows.map(row=>[row.id,row])));
    const ids=new Set([...remote.map(row=>row.id),...local.map(row=>row.id)]);
    return [...ids].map(id=>mergeState(maps[0].get(id),maps[1].get(id),maps[2].get(id),`${path}/${id}`)).filter(x=>x!==undefined);
  }
  // Posted financial documents must be edited as one unit. Field-level merging
  // could combine new lines with stale totals or payment entries.
  const posted=/^dữ liệu\/(orders|inventoryDocs|cashVouchers|ledger|cashEntries|debtAdjustments)\/[^/]+$/.test(path);
  if(!posted&&object(base)&&object(local)&&object(remote)){
    const result={};
    for(const key of new Set([...Object.keys(base),...Object.keys(local),...Object.keys(remote)])){
      const value=mergeState(base[key],local[key],remote[key],`${path}/${key}`);
      if(value!==undefined)result[key]=value;
    }
    return result;
  }
  const error=Error(`Thông tin này đã được sửa ở phiên khác (${path}). Bản đang sửa vẫn được giữ. Chọn “Sao lưu & tải bản mới” để đối chiếu.`);
  error.code='MERGE_CONFLICT';error.path=path;throw error;
}

// Documents dated on or before the closing date are frozen: none may be created,
// changed or removed by a normal save (only the close/reopen itself moves them).
const DATED=['orders','inventoryDocs','cashVouchers','cashEntries','ledger','debtAdjustments'];
const dmy=d=>d.slice(8,10)+'/'+d.slice(5,7)+'/'+d.slice(0,4);
export function validateClosedPeriod(state,base){
  if(!equal(state.periodClose,base.periodClose))throw Error('Sổ vừa được chốt hoặc mở lại ở nơi khác. Tải dữ liệu mới rồi làm lại.');
  const through=state.periodClose?.through;if(!through)return;
  // Carried-stock documents may only be relabelled by a product merge.
  const strip=r=>r?.periodCarry?{...r,lines:(r.lines||[]).map(({productId,palletCode,...l})=>l)}:r;
  for(const c of DATED){
    const old=new Map((base[c]||[]).map(r=>[r.id,r])),now=new Set();
    for(const r of state[c]||[]){now.add(r.id);const prev=old.get(r.id);if(((r.date&&r.date<=through)||(prev?.date&&prev.date<=through))&&!equal(strip(r),strip(prev)))throw Error(`Sổ đã chốt đến ${dmy(through)}: không tạo hoặc sửa chứng từ ngày ${dmy(r.date<=through?r.date:prev.date)} được.`)}
    for(const r of base[c]||[])if(r.date&&r.date<=through&&!now.has(r.id))throw Error(`Sổ đã chốt đến ${dmy(through)}: không xoá chứng từ ngày ${dmy(r.date)} được.`);
  }
}

export function validateMergedState(state,base){
  validateClosedPeriod(state,base);
  validateReturns(state,base);
  for(const [collection,number] of [['customers','code'],['products','code'],['inventoryDocs','docNo'],['orders','orderNo'],['cashVouchers','no'],['debtAdjustments','docNo']]){
    const ids=new Set(),numbers=new Set();
    for(const row of state[collection]||[]){
      const value=String(row[number]||'').toLocaleLowerCase('vi');
      if(ids.has(row.id)||(value&&numbers.has(value)))throw Error(`Trùng mã ${row[number]||row.id}. Hãy tải dữ liệu mới trước khi tạo thêm.`);
      ids.add(row.id);if(value)numbers.add(value);
    }
  }
  // Kiểm kê: số chênh do sổ kho tự tính theo giờ kiểm kê (warehouse.js countTarget), không chặn duyệt khi tồn sổ đổi.
  const touched=new Set();
  for(const p of state.products||[]){const old=(base.products||[]).find(x=>x.id===p.id);if(old&&(Number(p.openingStock||0)!==Number(old.openingStock||0)||p.code!==old.code)){if(!Number.isFinite(Number(p.openingStock||0))||Number(p.openingStock)<0)throw Error('Tồn đầu kỳ không hợp lệ.');touched.add(p.id)}}
  // Stock may go negative: sales are allowed to oversell (the UI warns). Issue and
  // destroy documents still check availability before they are created.
  void touched;
}

export async function commitMergedSnapshot(base,local,{fetchSnapshot,saveSnapshot,request,maxAttempts=5,prepared=null,checkpoint=()=>{},wait=pause}){
  for(let attempt=0;attempt<maxAttempts;attempt++){
    if(!prepared){
      const latest=await fetchSnapshot();
      // A shared draft can only be confirmed once, even with distinct order IDs.
      // Lookups by Set: comparing every invoice with every invoice froze the app for tens of
      // seconds per save once a warehouse held tens of thousands of invoices.
      const known=new Set();for(const o of base.orders||[])known.add(o.id);for(const o of latest.data.orders||[])known.add(o.id);
      const confirmedDrafts=new Set();for(const o of latest.data.orders||[])if(o.sourceDraftId)confirmedDrafts.add(o.sourceDraftId);
      for(const order of local.orders||[]){
        if(known.has(order.id))continue;
        if(order.sourceDraftId&&(confirmedDrafts.has(order.sourceDraftId)||
          (base.drafts||[]).some(d=>d.id===order.sourceDraftId)&&!(latest.data.drafts||[]).some(d=>d.id===order.sourceDraftId))){
          throw Object.assign(Error('Đơn nháp này đã được xác nhận hoặc đóng ở phiên khác. Hãy tải bản mới để xem chứng từ.'),{code:'MERGE_CONFLICT'});
        }
      }
      const merged=mergeState(base,allocateConcurrentNumbers(base,local,latest.data),latest.data);
      for(const order of merged.orders||[]){
        if(known.has(order.id))continue;
        order.previousDebt=Number((merged.customers||[]).find(c=>c.id===order.customerId)?.openingDebt||0)+
          (merged.ledger||[]).filter(e=>e.customerId===order.customerId&&e.orderId!==order.id&&e.orderId!==order.receiptId).reduce((sum,e)=>sum+Number(e.amount||0),0);
      }
      validateMergedState(merged,latest.data);
      if(equal(merged,latest.data))return {state:latest.data,revision:Number(latest.revision)};
      prepared={data:merged,revision:Number(latest.revision)};checkpoint(prepared);
    }
    try{
      // Persist and resend the exact same payload after an unknown response.
      // The server's request ID prevents duplicate stock/debt/cash entries.
      await saveSnapshot(prepared.data,prepared.revision,request);
      const saved=await fetchSnapshot();
      return {state:saved.data,revision:Number(saved.revision)};
    }catch(error){if(error.code==='40001'){prepared=null;checkpoint(null);if(attempt<maxAttempts-1){await wait(80+Math.random()*120*(attempt+1));continue}}throw error}
  }
}
