// Local backup of unsynced edits. localStorage holds only ~5 million characters, less
// than one month of a busy warehouse, so backups live in IndexedDB. The object returned
// has the synchronous localStorage API: reads come from memory (loaded once at start),
// writes update memory immediately and IndexedDB in the background. Existing backups in
// localStorage are moved over. Without IndexedDB (some private windows) it falls back to
// localStorage itself.
const DB='mk-recovery',STORE='kv';
const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});

export async function openRecoveryStore(prefix,legacy=globalThis.localStorage){
  let db;
  try{
    if(!globalThis.indexedDB)throw Error('no indexedDB');
    const open=indexedDB.open(DB,1);open.onupgradeneeded=()=>open.result.createObjectStore(STORE);
    db=await request(open);
  }catch{return legacy}
  const memory=new Map(),state={error:null},inflight=new Set();
  try{
    const tx=db.transaction(STORE,'readonly'),store=tx.objectStore(STORE);
    const [keys,values]=await Promise.all([request(store.getAllKeys()),request(store.getAll())]);
    keys.forEach((k,i)=>{if(String(k).startsWith(prefix))memory.set(String(k),values[i])});
  }catch{return legacy}
  const write=(key,value)=>{
    try{const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE);value===null?store.delete(key):store.put(value,key);
      return new Promise(resolve=>{tx.oncomplete=()=>{state.error=null;resolve(true)};tx.onerror=tx.onabort=()=>{state.error=tx.error||Error('IndexedDB');resolve(false)}})}
    catch(error){state.error=error;return Promise.resolve(false)}
  };
  const track=p=>{inflight.add(p);p.finally(()=>inflight.delete(p))};
  // Move old localStorage backups (only after IndexedDB confirmed the copy).
  for(let i=legacy.length-1;i>=0;i--){
    const key=legacy.key(i);if(!key?.startsWith(prefix)||memory.has(key))continue;
    const value=legacy.getItem(key);memory.set(key,value);
    if(await write(key,value))legacy.removeItem(key);
  }
  return {
    get length(){return memory.size},
    key:i=>[...memory.keys()][i]??null,
    getItem:key=>memory.has(key)?memory.get(key):null,
    setItem(key,value){value=String(value);memory.set(key,value);track(write(key,value));if(state.error)throw state.error},
    removeItem(key){memory.delete(key);track(write(key,null))},
    flush:()=>Promise.all([...inflight]),
    get lastError(){return state.error}
  };
}
