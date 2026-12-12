import {commitMergedSnapshot,mergeState,equal} from './state-commit.js';

// One in-flight immutable write plus the most recent local edits. A failed
// response never changes the request ID/payload of the write being retried.
export class SnapshotSync{
  constructor({record,recovery,fetchSnapshot,saveSnapshot,persist=()=>{},apply=()=>{},makeId=()=>crypto.randomUUID()}){
    this.base=structuredClone(recovery?.base||record.data);
    this.revision=Number(record.revision);
    this.pending=recovery?.pending|| (recovery?.data?{data:recovery.data,request:recovery.request||makeId(),confirmed:false}:null);
    this.head=recovery?.head||null;
    this.state=structuredClone(this.pending?.data||record.data);
    Object.assign(this,{fetchSnapshot,saveSnapshot,persist,apply,makeId});
    this.flight=null;this.completed=[];this.error=null;
  }
  snapshot(){return this.pending?{base:this.base,revision:this.revision,pending:this.pending,head:this.head}:null}
  enqueue(data,{confirmed=false}={}){
    if(confirmed&&this.completed.some(previous=>equal(previous,data)))return;
    if(this.pending&&equal(this.pending.data,data)){this.pending.confirmed||=confirmed;this.persist(this.snapshot());return}
    if(this.pending?.confirmed)throw Error('Chứng từ trước đang chờ lưu. Hãy thử lưu lại hoặc tải bản sao lưu trước khi lập chứng từ khác.');
    if(!this.pending&&equal(this.base,data))return;
    // base / pending.data / state / head.* are never changed in place (only replaced), so they
    // can share one copy: each extra copy of a 40k-invoice warehouse costs ~0.3 s per edit.
    this.pending={data:structuredClone(data),request:this.makeId(),confirmed};
    this.state=this.pending.data;this.persist(this.snapshot());
  }
  flush(){
    if(this.flight)return this.flight;
    if(!this.pending)return Promise.resolve(true);
    this.flight=this.run().finally(()=>{this.flight=null});return this.flight;
  }
  async run(){
    this.head??={base:this.base,data:this.pending.data,request:this.pending.request,prepared:null};
    this.persist(this.snapshot());const sent=this.head;
    try{
      const result=await commitMergedSnapshot(sent.base,sent.data,{
        fetchSnapshot:this.fetchSnapshot,saveSnapshot:this.saveSnapshot,request:sent.request,prepared:sent.prepared,
        checkpoint:prepared=>{sent.prepared=prepared;this.persist(this.snapshot())}
      });
      this.completed.push(sent.data);if(this.completed.length>5)this.completed.shift();
      this.head=null;this.revision=result.revision;
      let next;
      try{next=equal(this.pending.data,sent.data)?null:mergeState(sent.data,this.pending.data,result.state)}
      catch(error){this.base=structuredClone(sent.data);this.persist(this.snapshot());throw error}
      this.base=structuredClone(result.state);
      this.pending=next?{...this.pending,data:next}:null;
      this.state=structuredClone(next||result.state);this.error=null;
      this.persist(this.snapshot());this.apply(this.state);return true;
    }catch(error){this.error=error;this.persist(this.snapshot());throw error}
  }
  acceptRemote(record){
    if(this.pending||this.flight)return false;
    this.base=structuredClone(record.data);this.state=structuredClone(record.data);this.revision=Number(record.revision);
    this.error=null;this.apply(this.state);return true;
  }
}
