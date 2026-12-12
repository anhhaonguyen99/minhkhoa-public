import {describeChanges} from './activity-log.js';
// Storage of one warehouse. Two kinds, same interface for cloud.js:
//   load()  -> {data, revision}      first state (from the local cache when possible)
//   fetch() -> {data, revision}      latest state from the server
//   save(data, revision, request) -> new revision   (40001 when revision is stale)
// "snapshot": the whole warehouse is one JSON in mk_spaces.data (old storage).
// "rows":     every record is one row in mk_rows; only changed rows are sent, only rows
//             changed since the last pull are fetched, and the rows are cached in IndexedDB.

const SEP='\u0001',CHUNK_OPS=1500,CHUNK_BYTES=3_000_000;
const conflict=()=>Object.assign(Error('REVISION_CONFLICT'),{code:'40001'});

// JSON with sorted keys: rows coming back from Postgres (jsonb) do not keep key order.
export function canonical(value){
  if(value===null||typeof value!=='object')return JSON.stringify(value)??'null';
  if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
  return '{'+Object.keys(value).filter(k=>value[k]!==undefined).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
}
// A list is stored as rows when every element is an object with a unique, non-empty id.
export function keyedList(value){
  if(!Array.isArray(value)||!value.length)return false;
  const ids=new Set();
  for(const row of value){if(!row||typeof row!=='object'||Array.isArray(row)||typeof row.id!=='string'||!row.id||ids.has(row.id))return false;ids.add(row.id)}
  return true;
}
// Hai bản ghi trùng id làm danh sách không còn lưu theo dòng được: cả danh sách sẽ bị gộp thành một
// giá trị '$' và mọi dòng cũ bị xoá (sự cố 29/11/2026 với chứng từ kho). Bản ghi trùng sau được đổi id
// (thêm ~2, ~3…) để giữ đủ dữ liệu và danh sách vẫn lưu theo dòng.
export function fixDuplicateIds(key,value){
  if(!Array.isArray(value)||value.length<2)return 0;
  if(!value.every(r=>r&&typeof r==='object'&&!Array.isArray(r)&&typeof r.id==='string'&&r.id))return 0;
  const ids=new Set(),all=new Set(value.map(r=>r.id));let fixed=0;
  if(all.size===value.length)return 0;
  for(const row of value){
    if(!ids.has(row.id)){ids.add(row.id);continue}
    let n=2,next;do next=`${row.id}~${n++}`;while(all.has(next));
    console.warn(`Trùng id ${row.id} trong ${key}: đổi bản ghi sau thành ${next}`);
    row.id=next;all.add(next);ids.add(next);fixed++;
  }
  return fixed;
}
// Chặn gửi dồn dập: một trang app bị kẹt từng gửi ~1.500 lệnh lưu / giây (29/11/2026), làm hết kết nối
// của máy chủ và cả kho không tải được. Quá LIMIT lệnh trong 10 giây thì dừng hẳn 60 giây và báo tải lại
// trang (lỗi không phải "tạm thời" nên app không tự thử lại).
const LIMIT={apply:40,pull:60};
// Máy chủ báo xung đột phiên bản bằng PT409 (HTTP 409). Không dùng 40001 nữa: PostgREST tự chạy lại
// giao dịch lỗi 40001 không giới hạn, mỗi lệnh lưu bị từ chối thành một vòng lặp trong máy chủ (sự cố
// 29/11/2026). Trong app vẫn dùng code '40001' để các chỗ đang xử lý xung đột giữ nguyên.
export function conflictCode(error){
  if(error&&(error.code==='PT409'||error.message==='REVISION_CONFLICT'))return Object.assign(error instanceof Error?error:Object.assign(Error(error.message),error),{code:'40001'});
  return error;
}
export function makeGuard(){
  const recent={apply:[],pull:[]};let blockedUntil=0;
  const fail=()=>Object.assign(Error('Ứng dụng đã tạm dừng lưu vì gửi lên máy chủ quá nhiều lần. Hãy tải lại trang (Ctrl+F5).'),{code:'MK_FLOOD'});
  return (kind,now=Date.now())=>{
    if(now<blockedUntil)throw fail();
    const list=recent[kind];list.push(now);while(list.length&&list[0]<now-10000)list.shift();
    if(list.length>LIMIT[kind]){blockedUntil=now+60000;list.length=0;console.error('MK_FLOOD',kind);throw fail()}
  };
}
// Request id of one chunk: derived from the save's request id and the chunk content, so an
// identical retry is recognised by the server, while different content never reuses an id.
function hash128(str){
  let h1=1779033703,h2=3144134277,h3=1013904242,h4=2773480762;
  for(let i=0,k;i<str.length;i++){k=str.charCodeAt(i);h1=h2^Math.imul(h1^k,597399067);h2=h3^Math.imul(h2^k,2869860233);h3=h4^Math.imul(h3^k,951274213);h4=h1^Math.imul(h4^k,2716044179)}
  h1=Math.imul(h3^(h1>>>18),597399067);h2=Math.imul(h4^(h2>>>22),2869860233);h3=Math.imul(h1^(h3>>>17),951274213);h4=Math.imul(h2^(h4>>>19),2716044179);
  h1^=(h2^h3^h4);h2^=h1;h3^=h1;h4^=h1;
  return [h1,h2,h3,h4].map(h=>(h>>>0).toString(16).padStart(8,'0')).join('');
}
export function chunkRequest(request,chunk){
  const h=hash128(request+SEP+canonical(chunk));
  return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-${(8|parseInt(h[16],16)&3).toString(16)}${h.slice(17,20)}-${h.slice(20,32)}`;
}

// Rows of a state: Map key -> {c,i,d}.
function rowsOf(state){
  const out=new Map();
  for(const [key,value] of Object.entries(state||{})){
    if(value===undefined)continue;
    if(keyedList(value))for(const row of value)out.set(key+SEP+row.id,{c:key,i:row.id,d:row});
    else out.set('$'+SEP+key,{c:'$',i:key,d:{v:value}});
  }
  return out;
}
// Changes from `base` to `data`, each with the canonical JSON of the row in `base` (prior).
// Used for the local backup of unsynced edits: a few KB instead of the whole warehouse.
export function diffStates(base,data){
  const before=rowsOf(base),after=rowsOf(data),ops=[];
  for(const [k,r] of after){const old=before.get(k);if(old&&JSON.stringify(old.d)===JSON.stringify(r.d))continue;const prior=old?canonical(old.d):null;if(prior!==canonical(r.d))ops.push({c:r.c,i:r.i,d:r.d,prior})}
  for(const [k,old] of before)if(!after.has(k))ops.push({c:old.c,i:old.i,d:null,prior:canonical(old.d)});
  return ops;
}
// Re-apply backed-up changes on the latest state. A change is skipped when the row was
// changed elsewhere in the meantime (its current value differs from the recorded prior).
export function rebaseOps(latest,ops){
  const rows=rowsOf(latest),skipped=[];
  for(const op of ops){
    const k=op.c+SEP+op.i,cur=rows.get(k);
    if((cur?canonical(cur.d):null)!==op.prior){skipped.push(op);continue}
    if(op.d===null)rows.delete(k);else rows.set(k,{c:op.c,i:op.i,d:op.d});
  }
  const out={},lists=new Map();
  for(const r of rows.values()){if(r.c==='$'){out[r.i]=r.d.v;continue}if(!lists.has(r.c))lists.set(r.c,[]);lists.get(r.c).push(r.d)}
  for(const [c,list] of lists)out[c]=list;
  // keep the order of lists as in `latest`, new rows at the end
  for(const [key,value] of Object.entries(latest||{}))if(Array.isArray(value)&&Array.isArray(out[key])){const pos=new Map(value.map((r,n)=>[r?.id,n]));out[key].sort((a,b)=>(pos.get(a.id)??1e9)-(pos.get(b.id)??1e9))}
  return {data:structuredClone(out),skipped};
}

// One stored row. `json` (canonical JSON, sorted keys) is only needed to compare with rows
// coming back from Postgres: computed on first use instead of for all ~100k rows on load.
class Row{
  constructor(c,i,d,native,pos){this.c=c;this.i=i;this.d=d;this.native=native;this.pos=pos;this._json=undefined}
  // From `native` (the record as stored), so it is the same value as when computed eagerly.
  get json(){return this._json??=canonical(JSON.parse(this.native))}
}
export class RowStore{
  constructor({pull,apply,cache=null,describe=null,pullBounds=null,pullRange=null}){
    this.describe=describe;
    this.pullPage=pull;this.applyOps=apply;this.cache=cache;this.pullBounds=pullBounds;this.pullRange=pullRange;
    this.rows=new Map();this.coll=new Map();this.stamp=0;this.revision=0;this.seq=0;this.maxPos=0;this.cacheTimer=null;this.lock=Promise.resolve();
  }
  key(c,i){return c+SEP+i}
  get(c,i){return this.rows.get(c+SEP+i)}
  // Rows of one collection (Map id -> row), without copying.
  list(c){return this.coll.get(c)?.values()||[]}
  // Latest value of one top-level key, read-only (records are shared, not copied).
  value(c){
    const r=this.rows.get('$'+SEP+c);if(r)return r.d.v;
    const m=this.coll.get(c);return m?.size?[...m.values()].sort((a,b)=>a.pos-b.pos).map(r=>r.d):undefined;
  }
  put(c,i,d,pos,native){
    const k=this.key(c,i);let m=this.coll.get(c);
    this.stamp++;
    if(d===null||d===undefined){this.rows.delete(k);m?.delete(i);return}
    const old=this.rows.get(k);
    const row=new Row(c,i,d,native??JSON.stringify(d),old&&!pos?old.pos:(pos||++this.maxPos));
    this.rows.set(k,row);if(!m)this.coll.set(c,m=new Map());m.set(i,row);
    if(pos>this.maxPos)this.maxPos=pos;
  }
  async load(){
    const cached=await this.cache?.get().catch(()=>null);
    if(cached?.rows){for(const [c,i,d,pos] of cached.rows)typeof d==='string'?this.put(c,i,JSON.parse(d),pos,d):this.put(c,i,d,pos);this.revision=cached.revision;this.seq=cached.seq}
    // Máy chưa có dữ liệu: tải song song các đoạn; lỗi gì cũng quay về cách tải tuần tự bên dưới
    // (các dòng đã tải được ghi đè lại, không sai lệch).
    else if(this.pullBounds&&this.pullRange){try{await this.loadParallel()}catch(error){console.warn('Tải song song không được, tải tuần tự',error);this.seq=0}}
    try{await this.pull()}
    catch(error){if(!cached?.rows)throw error;this.offline=error}
    // Vừa tải toàn bộ: ghi vào máy ngay (không chờ 5 s), lỡ tải lại trang cũng không phải tải lại cả kho.
    if(!cached?.rows)this.saveCacheSoon(0);
    return {data:this.state(),revision:this.revision};
  }
  // Tải lần đầu song song (Kho giấy ~23 đoạn 5.000 dòng: tuần tự mất 22–25 s). Mốc chia đều khoảng
  // seq lấy từ máy chủ; sau đó pull() từ seq lớn nhất lấy phần đổi trong lúc tải và revision.
  async loadParallel(chunk=5000,workers=2){
    const b=await this.pullBounds(chunk);
    if(b.storage&&b.storage!=='rows')throw Error('Kho này chưa chuyển sang lưu theo dòng.');
    const max=Number(b.max_seq)||0,ends=[...new Set([...(b.bounds||[]).map(Number).filter(x=>x<max),max])].filter(x=>x>0).sort((x,y)=>x-y);
    const ranges=ends.map((end,n)=>[n?ends[n-1]:0,end]);let next=0;
    // Mỗi lần máy chủ trả tối đa 5.000 dòng: đoạn nhiều dòng hơn thì tải tiếp từ seq cuối cùng.
    // 2 luồng: 4 luồng làm máy chủ gói miễn phí quá tải (01/12/2026: nhiều đoạn quá 8 s bị cắt, lệnh lưu
    // của người khác chậm 5–10 s). Đoạn bị lỗi thì thử lại đúng đoạn đó, không tải lại cả kho.
    const range=async(after,through)=>{for(let attempt=0;;attempt++){try{return await this.pullRange(after,through)}catch(error){if(attempt>=2)throw error;await new Promise(r=>setTimeout(r,1500*(attempt+1)))}}};
    const work=async()=>{while(next<ranges.length){let [after,through]=ranges[next++];for(;;){const page=await range(after,through);for(const [c,i,d,,pos] of page.rows)this.put(c,i,d,pos);if(page.rows.length<5000)break;after=Number(page.rows[page.rows.length-1][3]);if(after>=through)break}}};
    await Promise.all(Array.from({length:Math.min(workers,ranges.length)},work));
    this.seq=max;this.revision=Number(b.revision);
    // Ghi vào bộ nhớ máy: load() ghi ngay sau khi pull() xong.
  }
  // Fetch rows changed since the last pull. Returns the changed rows with their value before
  // the pull ({c,i,prior}); pulls never overlap.
  pull(){const run=this.lock.then(()=>this.pullNow());this.lock=run.catch(()=>{});return run}
  async pullNow(){
    const changes=new Map(),seq0=this.seq;
    for(;;){
      const page=await this.pullPage(this.seq,5000);
      if(page.storage&&page.storage!=='rows')throw Error('Kho này chưa chuyển sang lưu theo dòng.');
      for(const [c,i,d,seq,pos] of page.rows){
        const k=this.key(c,i),old=this.rows.get(k);if(seq>this.seq)this.seq=seq;
        // Our own saved rows come back on the next pull: unchanged, nothing to merge.
        if(old&&d&&old.json===canonical(d)&&!changes.has(k)){if(pos){old.pos=pos;if(pos>this.maxPos)this.maxPos=pos}continue}
        if(!changes.has(k))changes.set(k,{c,i,prior:old});this.put(c,i,d,pos);
      }
      this.revision=Number(page.revision);
      if(page.rows.length<5000)break;
    }
    if(changes.size||this.seq!==seq0)this.saveCacheSoon();
    return [...changes.values()];
  }
  state(){
    const lists=new Map(),out={};
    for(const r of this.rows.values()){
      if(r.c==='$'){out[r.i]=JSON.parse(r.native).v;continue}
      if(!lists.has(r.c))lists.set(r.c,[]);lists.get(r.c).push(r);
    }
    for(const [c,list] of lists)out[c]=list.sort((a,b)=>a.pos-b.pos).map(r=>JSON.parse(r.native));
    return out;
  }
  // Changes from the stored rows to `data`: {c,i,d,native,prior}. d is a copy of the record
  // (data may keep changing while the save is on its way); prior is the stored row or undefined.
  // One JSON pass over the warehouse; only changed rows are copied.
  diffOps(data){
    const ops=[],seen=new Set(),add=(c,i,d)=>{const k=this.key(c,i),r=this.rows.get(k);seen.add(k);const native=JSON.stringify(d);if(r&&r.native===native)return;if(r?.json!==canonical(d))ops.push({c,i,d:JSON.parse(native),native,prior:r})};
    for(const [key,value] of Object.entries(data)){
      if(value===undefined)continue;
      if(keyedList(value)||fixDuplicateIds(key,value)&&keyedList(value))for(const row of value)add(key,row.id,row);
      else add('$',key,{v:value});
    }
    const removed=[];
    for(const [k,r] of this.rows)if(!seen.has(k))removed.push({c:r.c,i:r.i,d:null,prior:r});
    // Deletions and records first, top-level values ($: invoiceNumbering, periodClose…) last:
    // a save split in several requests only "commits" its meaning with the final one.
    return [...removed.filter(o=>o.c!=='$'),...ops.filter(o=>o.c!=='$'),...removed.filter(o=>o.c==='$'),...ops.filter(o=>o.c==='$')];
  }
  diff(data){return this.diffOps(data)}
  chunks(ops){
    const out=[];let cur=[],bytes=0;
    for(const op of ops){const size=op.d===null?64:(op.native??JSON.stringify(op.d)).length+64;
      if(cur.length&&(cur.length>=CHUNK_OPS||bytes+size>CHUNK_BYTES)){out.push(cur);cur=[];bytes=0}
      cur.push(op);bytes+=size}
    if(cur.length)out.push(cur);return out;
  }
  save(data,expected,request){return this.saveOps(this.diffOps(data),expected,request,data)}
  // Send prepared changes (from diffOps). `state` is the warehouse after the changes (for the log).
  async saveOps(ops,expected,request,state){
    if(Number(expected)!==Number(this.revision))throw conflict();
    if(!ops.length)return this.revision;
    // Sổ nhật ký: readable entries for this save go with the first request ("~log" ops are
    // written to mk_activity by the server, never stored as rows).
    let logs=[];try{logs=this.describe?this.describe(ops,(c,i)=>this.rows.get(c+SEP+i)?.d,state):[]}catch(e){console.warn('activity log',e)}
    let revision=this.revision;const chunks=this.chunks(ops);
    if(logs.length)chunks[0]=[...logs.map((d,n)=>({c:'~log',i:String(n),d})),...chunks[0]];
    for(const [index,chunk] of chunks.entries()){
      const send=chunk.map(op=>({c:op.c,i:op.i,d:op.d}));
      revision=Number(await this.applyOps(revision,send,chunkRequest(request,send),index));
      for(const op of chunk)if(op.c!=='~log')this.put(op.c,op.i,op.d,undefined,op.native);
      this.revision=revision;
    }
    this.saveCacheSoon();
    return revision;
  }
  saveCacheSoon(delay=5000){
    if(!this.cache)return;clearTimeout(this.cacheTimer);
    // Rows are cached as JSON text: copying 100k strings into IndexedDB is several times cheaper
    // than copying 100k objects. Written when the app has been quiet for a few seconds.
    this.cacheTimer=setTimeout(()=>{void this.cache.set({revision:this.revision,seq:this.seq,rows:[...this.rows.values()].map(r=>[r.c,r.i,r.native,r.pos])}).catch(()=>{})},delay);
  }
}

// IndexedDB cache of one warehouse's rows (per user).
const DB='mk-row-cache',STORE='spaces';
const idb=()=>new Promise((resolve,reject)=>{const r=indexedDB.open(DB,1);r.onupgradeneeded=()=>r.result.createObjectStore(STORE);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
export function rowCache(key){
  if(!globalThis.indexedDB)return null;
  const run=(mode,fn)=>idb().then(db=>new Promise((resolve,reject)=>{const tx=db.transaction(STORE,mode),req=fn(tx.objectStore(STORE));tx.oncomplete=()=>resolve(req?.result);tx.onerror=tx.onabort=()=>reject(tx.error)}));
  return {get:()=>run('readonly',s=>s.get(key)),set:value=>run('readwrite',s=>s.put(value,key))};
}
// Giữ dữ liệu đã tải của các tài khoản dùng gần nhất trên trình duyệt này (mặc định 4), xoá phần còn lại.
// Trước đây xoá hết dữ liệu của tài khoản khác: 2 nhân viên dùng chung một máy thì mỗi lần đổi tài khoản
// phải tải lại cả Kho giấy (01/12/2026: hàng chục lần / ngày, làm máy chủ quá tải).
const USED_KEY='mk-row-cache-users';
export async function dropOtherCaches(prefix,keep=4){
  if(!globalThis.indexedDB)return;
  let used={};try{used=JSON.parse(localStorage.getItem(USED_KEY)||'{}')||{}}catch{}
  used[prefix]=Date.now();
  const recent=Object.entries(used).sort((a,b)=>b[1]-a[1]).slice(0,keep).map(([p])=>p);
  try{localStorage.setItem(USED_KEY,JSON.stringify(Object.fromEntries(recent.map(p=>[p,used[p]]))))}catch{}
  try{const db=await idb();const tx=db.transaction(STORE,'readwrite'),s=tx.objectStore(STORE);const keys=await new Promise(r=>{const q=s.getAllKeys();q.onsuccess=()=>r(q.result)});for(const k of keys)if(!recent.some(p=>String(k).startsWith(p)))s.delete(k)}catch{}
}

// The store of one warehouse on one Supabase project.
export function openSpaceStore(client,spaceId,storage,cacheKey){
  const guard=makeGuard();
  if(storage!=='rows'){
    const fetch=async()=>{const {data,error}=await client.from('mk_spaces').select('data,revision').eq('id',spaceId).single();if(error)throw error;return {data:data.data,revision:Number(data.revision)}};
    return {kind:'snapshot',load:fetch,fetch,
      async save(data,revision,request){guard('apply');const {data:next,error}=await client.rpc('mk_save_state',{p_scope:spaceId,p_revision:revision,p_data:data,p_request:request});if(error)throw conflictCode(error);return Number(next)}};
  }
  const store=new RowStore({
    pull:async(since,limit)=>{guard('pull');const {data,error}=await client.rpc('mk_pull_rows',{p_scope:spaceId,p_since:since,p_limit:limit});if(error)throw error;return data},
    pullBounds:async chunk=>{guard('pull');const {data,error}=await client.rpc('mk_pull_bounds',{p_scope:spaceId,p_chunk:chunk});if(error)throw error;return data},
    // Không tính vào bộ chặn gửi dồn dập: chỉ dùng khi tải lần đầu, số lệnh có hạn (mỗi lệnh tiến
    // seq về phía trước, tối đa 32 đoạn); lệnh mk_pull_bounds trước đó vẫn được tính.
    pullRange:async(after,through)=>{const {data,error}=await client.rpc('mk_pull_range',{p_scope:spaceId,p_after:after,p_through:through});if(error)throw error;return data},
    // Bộ chặn đếm mỗi LẦN LƯU (đoạn đầu tiên), không đếm từng đoạn: một lần lưu lớn (chốt sổ, nhập file ~80.000
    // dòng = hàng chục đoạn) bị cắt giữa chừng thì sổ ở trạng thái xoá dở. Vòng lặp gửi lệnh lưu vẫn bị chặn vì
    // mỗi vòng là một lần lưu mới. Thử chốt sổ Kho giấy trên bộ thử 01/12/2026: bị chặn sau 30.000 hoá đơn.
    apply:async(revision,ops,request,chunk=0)=>{if(!chunk)guard('apply');const {data,error}=await client.rpc('mk_apply_rows',{p_scope:spaceId,p_revision:revision,p_ops:ops,p_request:request});if(error)throw conflictCode(error);return data},
    cache:rowCache(cacheKey),
    describe:describeChanges
  });
  let loaded=null;
  return {kind:'rows',store,
    load:()=>loaded??=store.load(),
    async fetch(){if(!loaded)return this.load();await store.pull();return {data:store.state(),revision:store.revision}},
    save:(data,revision,request)=>store.save(data,revision,request)};
}
