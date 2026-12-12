// Merge two products into one of them or into a new product. Every document line,
// draft, revision, last price and opening stock moves to the kept product; the
// removed codes are remembered (aliases / mergedIds) so file imports still match
// them and the old-invoice history of both codes stays reachable.
import {codeKey} from './legacy-sales.js';

const COLLECTIONS=['orders','drafts','inventoryDocs','purchaseDrafts'];
const lineSets=doc=>[doc.lines||[],...(doc.revisions||[]).map(r=>r.lines||[])];

export function productUsage(state,productId){
  let documents=0,lines=0;
  for(const c of COLLECTIONS)for(const doc of state[c]||[]){const n=lineSets(doc).flat().filter(l=>l.productId===productId).length;if(n){documents++;lines+=n}}
  return {documents,lines};
}

// target: 'a' | 'b' | 'new'; fresh: {code,name,unit,group} when target is 'new'.
export function mergeProducts(state,{aId,bId,target,fresh={}},makeId){
  const a=state.products.find(p=>p.id===aId),b=state.products.find(p=>p.id===bId);
  if(!a||!b)throw Error('Chọn đủ 2 mã hàng.');
  if(a.id===b.id)throw Error('Hai mã phải khác nhau.');
  let keep;
  if(target==='a')keep=a;
  else if(target==='b')keep=b;
  else{
    const code=String(fresh.code||'').trim(),name=String(fresh.name||'').trim();
    if(!code||!name)throw Error('Nhập mã và tên cho mã hàng mới.');
    if(state.products.some(p=>p.id!==a.id&&p.id!==b.id&&codeKey(p.code)===codeKey(code)))throw Error('Mã '+code+' đã tồn tại.');
    keep={id:makeId('p'),type:a.type||'Hàng hóa',group:fresh.group||a.group,code,name,unit:String(fresh.unit||a.unit||'').trim()||a.unit,purchasePrice:Number(a.purchasePrice||b.purchasePrice||0),defaultPrice:Number(a.defaultPrice||b.defaultPrice||0),openingStock:0,reorder:0};
    if(a.trackStock===false&&b.trackStock===false)keep.trackStock=false;
    state.products.push(keep);
  }
  const removed=[a,b].filter(p=>p.id!==keep.id),ids=new Set(removed.map(p=>p.id));
  // Opening stock lives in a pallet named <CODE>-TONDAU: sum it and rename references.
  const oldOpening=new Map([a,b].map(p=>[`${p.code}-TONDAU`,true]));
  keep.openingStock=[a,b].filter(p=>p.trackStock!==false).reduce((n,p)=>n+Number(p.openingStock||0),0);
  const keptOpening=`${keep.code}-TONDAU`;
  let moved=0;
  for(const c of COLLECTIONS)for(const doc of state[c]||[])for(const set of lineSets(doc))for(const line of set){
    if(ids.has(line.productId)||line.productId===keep.id){
      if(ids.has(line.productId)){line.productId=keep.id;moved++}
      if(oldOpening.has(line.palletCode))line.palletCode=keptOpening;
    }
  }
  for(const t of state.transactions||[])if(ids.has(t.productId))t.productId=keep.id;
  // Latest price per customer: keep the newest of the merged codes.
  const prices=new Map();
  for(const x of state.lastPrices||[]){
    if(!ids.has(x.productId)&&x.productId!==keep.id){prices.set(x.id,x);continue}
    const key=x.customerId+'|'+keep.id,old=prices.get(key),entry={...x,id:key,productId:keep.id};
    if(!old||entry.date>old.date||(entry.date===old.date&&String(entry.invoice)>String(old.invoice)))prices.set(key,entry);
  }
  if(state.lastPrices)state.lastPrices=[...prices.values()];
  keep.aliases=[...new Set([...(keep.aliases||[]),...removed.flatMap(p=>[p.code,...(p.aliases||[])])])].filter(code=>codeKey(code)!==codeKey(keep.code));
  keep.mergedIds=[...new Set([...(keep.mergedIds||[]),...removed.flatMap(p=>[p.id,...(p.mergedIds||[])])])];
  keep.mergeLog=[...(keep.mergeLog||[]),{at:new Date().toISOString(),from:removed.map(p=>({id:p.id,code:p.code,name:p.name,unit:p.unit,openingStock:Number(p.openingStock||0)}))}];
  if(keep.discontinued&&removed.some(p=>!p.discontinued))delete keep.discontinued;
  state.products=state.products.filter(p=>!ids.has(p.id));
  return {keep,removed,moved};
}
