export async function tabIdentity(){
  let id=sessionStorage.getItem('mk-sync-tab')||crypto.randomUUID();
  if(navigator.locks){
    const claim=key=>new Promise(resolve=>{
      navigator.locks.request('mk-tab-'+key,{ifAvailable:true},lock=>{
        resolve(Boolean(lock));return lock?new Promise(()=>{}):undefined;
      }).catch(()=>resolve(false));
    });
    if(!await claim(id)){id=crypto.randomUUID();await claim(id)}
  }else id=crypto.randomUUID();
  sessionStorage.setItem('mk-sync-tab',id);return id;
}
export function parseRecovery(raw){
  if(!raw)return null;
  try{const record=JSON.parse(raw),data=record.pending?.data||record.data;
    if(record.rows&&Array.isArray(record.ops))return record;
    if(!data||!['products','customers','orders','drafts','inventoryDocs'].every(key=>Array.isArray(data[key])))return null;
    return record;
  }catch{return null}
}
export async function findRecovery(storage,cacheKey,tabId){
  const key=sessionStorage.getItem(cacheKey+'-pending-key-'+tabId)||cacheKey+'-pending-'+tabId,own=storage.getItem(key);
  if(own)return {key,record:parseRecovery(own),corrupt:!parseRecovery(own),source:key};
  const held=new Set((await navigator.locks?.query())?.held?.map(lock=>lock.name)||[]);
  const prefix=cacheKey+'-pending',candidates=[];
  for(let i=0;i<storage.length;i++){
    const candidate=storage.key(i);
    if(candidate===prefix)candidates.push(candidate);
    else if(candidate.startsWith(prefix+'-')){
      const owner=parseRecovery(storage.getItem(candidate))?.tabId||candidate.slice(prefix.length+1);
      if(!held.has('mk-tab-'+owner))candidates.push(candidate);
    }
  }
  if(candidates.length===1){const raw=storage.getItem(candidates[0]);return {key,record:parseRecovery(raw),corrupt:!parseRecovery(raw),source:candidates[0]}}
  return {key,record:null,others:candidates};
}
