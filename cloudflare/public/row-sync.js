// Đồng bộ theo phần thay đổi (kho lưu theo dòng). Thay cho SnapshotSync ở kho "rows":
//  - enqueue chỉ ghi nhận "có thay đổi" (không sao chép, không so sánh cả kho);
//  - mỗi lần lưu: tải các dòng người khác vừa sửa và ghép vào dữ liệu đang mở (từng dòng),
//    so một lượt để lấy các dòng thay đổi, kiểm tra / đánh lại số chỉ trên các dòng đó và
//    gửi đúng các dòng đó;
//  - dữ liệu đang mở được sửa tại chỗ (thêm / thay / bỏ từng dòng), không thay cả kho.
// Cùng giao diện với SnapshotSync cho cloud.js: pending, revision, state, base, enqueue, flush,
// acceptRemote, snapshot.
import {mergeState,equal} from './state-commit.js';
import {canonical,keyedList} from './space-store.js';
import {validateReturns} from './commerce-actions.js';
import {palletLedger} from './warehouse.js';
import {pause} from './sync-network.js';

const SEP='\u0001';
const sameRow=(value,row)=>value===undefined?!row:!!row&&(JSON.stringify(value)===row.native||canonical(value)===row.json);
// The selected tab is a per-user UI preference: never taken from another session.
const LOCAL_ONLY=new Set(['activeDraftId','activePurchaseId']);

export class RowSync{
  constructor({store,record,recovery,persist=()=>{},apply=()=>{},makeId=()=>crypto.randomUUID(),beforeSave=null}){
    this.beforeSave=beforeSave;
    this.store=store;this.local=recovery?.pending?.data||record.data;this.revision=Number(store.revision??record.revision);
    this.pending=recovery?.pending?{request:recovery.pending.request||makeId(),confirmed:!!recovery.pending.confirmed}:null;
    Object.assign(this,{persist,apply,makeId});
    this.version=0;this.changed=new Set();this.flight=null;this.error=null;this.conflicts=new Map();this.goneDrafts=new Set();this.lock=Promise.resolve();
    // Read-only view of the last saved data (customers sharing reads base.customers…).
    this.base=new Proxy({},{get:(_,k)=>typeof k==='string'?store.value(k):undefined});
  }
  get state(){return this.local}
  snapshot(){return this.pending?{rows:true,revision:this.revision,pending:this.pending}:null}
  // Unsynced changes for the local backup: {c,i,d,prior} with prior = canonical JSON or null.
  backupOps(){return this.diffOps().map(o=>({c:o.c,i:o.i,d:o.d,prior:o.prior?o.prior.json:null}))}
  // Changed rows of the open data. Comparing the whole warehouse costs ~0.3 s with a year of
  // invoices; confirming a document runs it for the local backup and then again for the save,
  // so the result is reused while nothing changed in between (same open data, no new edit,
  // no stored row changed). The save takes it once (it may renumber rows in place).
  diffOps({take=false}={}){
    // Rows derived from others (debt anchors, debt-anchor.js) are brought up to date first.
    const derived=this.beforeSave?this.beforeSave(this.local):0;
    const memo=this.diffMemo,stamp=this.store.stamp;
    let ops;
    if(!derived&&memo&&memo.local===this.local&&memo.version===this.version&&memo.stamp===stamp)ops=memo.ops;
    else ops=this.store.diffOps(this.local);
    this.diffMemo=take?null:{local:this.local,version:this.version,stamp,ops};
    return ops;
  }
  enqueue(data,{confirmed=false}={}){
    if(this.pending?.confirmed&&data!==this.local)throw Error('Chứng từ trước đang chờ lưu. Hãy thử lưu lại hoặc tải bản sao lưu trước khi lập chứng từ khác.');
    this.local=data;this.version++;
    if(this.pending)this.pending.confirmed||=confirmed;else this.pending={request:this.makeId(),confirmed};
    this.persist(this.snapshot());
  }
  flush(){
    if(this.flight)return this.flight;
    if(!this.pending)return Promise.resolve(true);
    this.flight=this.run().finally(()=>{this.flight=null});return this.flight;
  }
  // Pull rows changed elsewhere and merge them into the open data, one row at a time.
  pullAbsorb(){const run=this.lock.then(async()=>{const changes=await this.store.pull();this.absorb(changes);for(const ch of changes)this.changed.add(ch.c==='$'?ch.i:ch.c);this.revision=this.store.revision;return changes});this.lock=run.catch(()=>{});return run}
  async run(){
    try{
      for(let attempt=0;;attempt++){
        await this.pullAbsorb();
        this.checkConflicts();
        const version=this.version,ops=this.diffOps({take:true});
        if(ops.length)this.prepare(ops);
        try{await this.store.saveOps(ops,this.store.revision,this.pending.request,this.local)}
        catch(error){if(error.code==='40001'&&attempt<4){await pause(80+Math.random()*120*(attempt+1));continue}throw error}
        this.revision=this.store.revision;this.goneDrafts.clear();
        if(this.version===version)this.pending=null;
        break;
      }
      this.error=null;this.persist(this.snapshot());this.apply(this.local,this.meta());return true;
    }catch(error){this.error=error;this.persist(this.snapshot());throw error}
  }
  // "Tải dữ liệu mới" without unsaved edits: only the rows changed elsewhere.
  async pullRemote(){
    if(this.pending||this.flight)return false;
    const changes=await this.pullAbsorb();
    if(changes.length)this.apply(this.local,{...this.meta(),remote:true});
    return changes.length>0;
  }
  // Lists of the open data changed by merging / renumbering since the last apply (for caches).
  meta(){const changed=[...this.changed];this.changed.clear();return {live:true,changed}}
  acceptRemote(record){
    if(this.pending||this.flight)return false;
    this.local=record.data;this.revision=Number(record.revision);this.conflicts.clear();
    this.error=null;this.apply(this.local,{live:true});return true;
  }

  // ---- merging rows changed elsewhere ------------------------------------------------------
  absorb(changes){
    if(!changes.length)return;
    const local=this.local,lists=new Map(),removed=new Map();
    const index=c=>{let m=lists.get(c);if(!m){m=new Map();if(Array.isArray(local[c]))local[c].forEach((r,n)=>{if(r&&typeof r==='object')m.set(r.id,n)});lists.set(c,m)}return m};
    const tops=[];
    for(const ch of changes){
      const {c,i,prior}=ch,latest=this.store.get(c,i),k=c+SEP+i;
      if(c==='$'){tops.push(ch);continue}
      if(c==='drafts'&&prior&&!latest)this.goneDrafts.add(i);
      const at=index(c).get(i),cur=at===undefined?undefined:local[c][at];
      let next;
      if(sameRow(cur,latest)){this.conflicts.delete(k);continue}
      if(sameRow(cur,prior))next=latest?structuredClone(latest.d):undefined;
      else{try{next=mergeState(prior?.d,cur,latest?.d,`dữ liệu/${c}/${i}`)}catch(error){this.conflicts.set(k,error);continue}}
      if(next===undefined){if(at!==undefined){let s=removed.get(c);if(!s)removed.set(c,s=new Set());s.add(i)}continue}
      if(at!==undefined)local[c][at]=next;
      else{if(!Array.isArray(local[c]))local[c]=[];index(c).set(i,local[c].length);local[c].push(next)}
    }
    for(const [c,ids] of removed)local[c]=local[c].filter(r=>!ids.has(r?.id));
    // Top-level values last: a list that became empty is stored as {v:[]} under '$'.
    for(const {i,prior} of tops){
      if(LOCAL_ONLY.has(i))continue;
      const latest=this.store.get('$',i),value=local[i],cur=value===undefined||keyedList(value)?undefined:{v:value};
      if(sameRow(cur,latest)){this.conflicts.delete('$'+SEP+i);continue}
      if(!latest&&cur===undefined)continue;
      if(sameRow(cur,prior)){if(latest)local[i]=structuredClone(latest.d.v);else if(!keyedList(value))delete local[i];continue}
      try{const v=mergeState(prior?.d.v,value,latest?.d.v,`dữ liệu/${i}`);if(v===undefined)delete local[i];else local[i]=v}
      catch(error){this.conflicts.set('$'+SEP+i,error)}
    }
  }
  checkConflicts(){
    for(const [k,error] of this.conflicts){
      const [c,i]=k.split(SEP),latest=this.store.get(c,i);
      const cur=c==='$'?(this.local[i]===undefined||keyedList(this.local[i])?undefined:{v:this.local[i]}):(this.local[c]||[]).find(r=>r?.id===i);
      if(sameRow(cur,latest))this.conflicts.delete(k);else throw error;
    }
  }

  // ---- checks and automatic numbers on the changed rows only ------------------------------
  prepare(ops){
    const store=this.store,local=this.local,byKey=new Map(ops.map(o=>[o.c+SEP+o.i,o])),touched=new Set();
    const fresh=c=>ops.filter(o=>o.c===c&&o.d&&!o.prior);
    // A shared draft can only be confirmed once, even with distinct order IDs.
    const newOrders=fresh('orders');
    if(newOrders.some(o=>o.d.sourceDraftId)){
      const confirmed=new Set();for(const r of store.list('orders'))if(r.d.sourceDraftId)confirmed.add(r.d.sourceDraftId);
      for(const o of newOrders){const s=o.d.sourceDraftId;if(s&&(confirmed.has(s)||this.goneDrafts.has(s)))throw Object.assign(Error('Đơn nháp này đã được xác nhận hoặc đóng ở phiên khác. Hãy tải bản mới để xem chứng từ.'),{code:'MERGE_CONFLICT'})}
    }
    // IDs are stable; only newly created automatic display numbers may be reassigned when
    // another session has already used the same number.
    const changed=new Map();
    for(const [c,field,pattern] of [
      ['orders','orderNo',/^(BH|HD[GNK]?)?\d+$/],['inventoryDocs','docNo',/^(KK|KKN|KKX|PN|PX|TH)\d+$/],
      ['cashVouchers','no',/^(PT|PC)\d+$/],['debtAdjustments','docNo',/^(CK|DC)\d+$/],['customers','code',/^KH\d+$/]
    ]){
      const list=fresh(c).filter(o=>pattern.test(o.d[field]||''));if(!list.length)continue;
      const used=new Map();for(const r of store.list(c))if(!byKey.has(c+SEP+r.i))used.set(r.d[field],r.i);
      for(const o of ops)if(o.c===c&&o.d&&o.prior)used.set(o.d[field],o.i);
      for(const o of list){
        const previous=o.d[field];
        if(used.has(previous)&&used.get(previous)!==o.i){
          const prefix=previous.match(/^[A-Z]+/)?.[0]||'',width=previous.length-prefix.length;
          const n=Math.max(0,...[...used.keys(),...list.map(x=>x.d[field])].filter(x=>prefix?String(x).startsWith(prefix):/^\d+$/.test(String(x))).map(x=>parseInt(String(x).slice(prefix.length),10)||0))+1;
          o.d[field]=prefix+String(n).padStart(width,'0');changed.set(o.i,{previous,value:o.d[field]});touched.add(o);
        }
        used.set(o.d[field],o.i);
      }
    }
    if(changed.size)for(const o of ops){
      if(!o.d)continue;const r=o.d;let ch;
      if(o.c==='ledger'&&(ch=changed.get(r.orderId))){r.orderNo=ch.value;if(r.description)r.description=r.description.replace(ch.previous,ch.value);touched.add(o)}
      if(o.c==='orders'&&(ch=changed.get(r.receiptId))){r.receiptNo=ch.value;touched.add(o)}
      if(o.c==='cashVouchers'&&(ch=changed.get(r.saleOrderId))){r.saleOrderNo=ch.value;if(r.note)r.note=r.note.replace(ch.previous,ch.value);touched.add(o)}
      if(o.c==='inventoryDocs'&&(ch=changed.get(r.returnOrderId))){r.returnOrderNo=ch.value;touched.add(o)}
    }
    // Automatic lot codes of new receipts must not reuse a code another session just used.
    const receipts=fresh('inventoryDocs').filter(o=>o.d.type==='receipt'&&(o.d.lines||[]).some(l=>l.autoPallet&&l.palletCode));
    if(receipts.length){
      const lots=new Set();for(const r of store.list('inventoryDocs'))for(const l of r.d.lines||[])lots.add(`${l.productId}/${l.palletCode}`);
      for(const o of receipts)for(const line of o.d.lines||[]){
        if(!line.autoPallet||!line.palletCode)continue;
        const prefix=line.palletCode.replace(/-\d+$/,'');let n=Number(line.palletCode.slice(prefix.length+1))||1;
        while(lots.has(`${line.productId}/${line.palletCode}`)){line.palletCode=prefix+'-'+String(++n).padStart(2,'0');touched.add(o)}
        lots.add(`${line.productId}/${line.palletCode}`);
      }
    }
    // Previous debt printed on a new invoice: from the latest ledger (other sessions included).
    if(newOrders.length){
      const ids=new Set(newOrders.map(o=>o.d.customerId)),entries=new Map();
      const add=e=>{if(e&&ids.has(e.customerId)){let l=entries.get(e.customerId);if(!l)entries.set(e.customerId,l=[]);l.push(e)}};
      for(const r of store.list('ledger'))if(!byKey.has('ledger'+SEP+r.i))add(r.d);
      for(const o of ops)if(o.c==='ledger')add(o.d);
      for(const o of newOrders){
        const cu=byKey.get('customers'+SEP+o.d.customerId)?.d||store.get('customers',o.d.customerId)?.d;
        const value=Number(cu?.openingDebt||0)+(entries.get(o.d.customerId)||[]).filter(e=>e.orderId!==o.d.id&&e.orderId!==o.d.receiptId).reduce((n,e)=>n+Number(e.amount||0),0);
        if(o.d.previousDebt!==value){o.d.previousDebt=value;touched.add(o)}
      }
    }
    // Changed rows go back into the open data too (new numbers, lot codes, previous debt).
    for(const o of touched){o.native=JSON.stringify(o.d);this.setLocal(o.c,o.i,JSON.parse(o.native));this.changed.add(o.c)}
    this.validate(ops);
  }
  setLocal(c,i,d){
    if(c==='$'){this.local[i]=d.v;return}
    const list=this.local[c],at=list.findIndex(r=>r?.id===i);if(at>=0)list[at]=d;
  }
  validate(ops){
    const store=this.store,local=this.local;
    // Documents dated on or before the closing date are frozen.
    if(ops.some(o=>o.c==='$'&&o.i==='periodClose'))throw Error('Sổ vừa được chốt hoặc mở lại ở nơi khác. Tải dữ liệu mới rồi làm lại.');
    const through=store.get('$','periodClose')?.d.v?.through;
    if(through){
      const dmy=d=>d.slice(8,10)+'/'+d.slice(5,7)+'/'+d.slice(0,4);
      const strip=r=>r?.periodCarry?{...r,lines:(r.lines||[]).map(({productId,palletCode,...l})=>l)}:r;
      for(const o of ops){
        if(!['orders','inventoryDocs','cashVouchers','cashEntries','ledger','debtAdjustments'].includes(o.c))continue;
        const r=o.d,prev=o.prior?.d;
        if(!r){if(prev?.date&&prev.date<=through)throw Error(`Sổ đã chốt đến ${dmy(through)}: không xoá chứng từ ngày ${dmy(prev.date)} được.`);continue}
        if(((r.date&&r.date<=through)||(prev?.date&&prev.date<=through))&&!equal(strip(r),strip(prev)))throw Error(`Sổ đã chốt đến ${dmy(through)}: không tạo hoặc sửa chứng từ ngày ${dmy(r.date<=through?r.date:prev.date)} được.`);
      }
    }
    // Returns: the open data is the merged state; the base is the last saved rows.
    if(ops.some(o=>o.c==='orders'||o.c==='inventoryDocs'||o.c==='deletedDocs')){
      const base={periodClose:store.value('periodClose'),inventoryDocs:[...store.list('inventoryDocs')].map(r=>r.d),orders:[...store.list('orders')].map(r=>r.d)};
      validateReturns(local,base);
    }
    // Unique numbers: only the changed rows are checked against the whole list.
    for(const [c,field] of [['customers','code'],['products','code'],['inventoryDocs','docNo'],['orders','orderNo'],['cashVouchers','no'],['debtAdjustments','docNo']]){
      const mine=new Map();
      for(const o of ops){if(o.c!==c||!o.d)continue;const v=String(o.d[field]||'').toLowerCase();if(!v)continue;if(mine.has(v)&&mine.get(v)!==o.i)throw Error(`Trùng mã ${o.d[field]}. Hãy tải dữ liệu mới trước khi tạo thêm.`);mine.set(v,o.i)}
      if(!mine.size)continue;
      for(const r of local[c]||[]){const v=String(r?.[field]||'').toLowerCase();if(v&&mine.has(v)&&mine.get(v)!==r.id)throw Error(`Trùng mã ${r[field]}. Hãy tải dữ liệu mới trước khi tạo thêm.`)}
    }
    for(const o of ops){
      if(o.c!=='products'||!o.d||!o.prior)continue;const p=o.d,old=o.prior.d;
      if((Number(p.openingStock||0)!==Number(old.openingStock||0)||p.code!==old.code)&&(!Number.isFinite(Number(p.openingStock||0))||Number(p.openingStock)<0))throw Error('Tồn đầu kỳ không hợp lệ.');
    }
  }
}
