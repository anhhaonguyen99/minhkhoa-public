// Công nợ nhà cung cấp (phải trả). Số dư = nợ đầu kỳ + mua hàng chưa trả + điều chỉnh
//  − thanh toán (phiếu chi "Trả nhà cung cấp") − bù trừ với khách hàng.
// Mua hàng và thanh toán được tính lại từ phiếu nhập / phiếu chi đã có (không sao chép),
// nên sửa hay xoá chứng từ thì công nợ tự đúng. Chỉ nợ đầu kỳ, điều chỉnh và bù trừ được
// lưu riêng (state.suppliers, state.supplierEntries).
// Nhà cung cấp được nhận diện theo tên (không phân biệt hoa thường, dấu).
import {isPosted} from './approval.js';
import {customerMetrics} from './customer-register.js';
import {COMMON,DEFAULT_KHO,khoOf,khoName} from './kho-tag.js';

// Một người vừa là khách vừa là NCC: tên phải giống hệt (giữ dấu, không phân biệt hoa thường, bỏ dấu cách
// và ký tự đặc biệt). Không dùng fold vì bỏ dấu làm "MẠNH DŨNG" (khách) trùng "MẠNH DUNG" (NCC).
export const personKey=v=>String(v??'').normalize('NFC').toLocaleLowerCase('vi').replace(/[^\p{L}\p{N}]/gu,'');
export const fold=v=>String(v??'').normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/gi,'d').toLowerCase().replace(/[^a-z0-9]/g,'');
export const SUPPLIER_TYPE={purchase:'Nhập mua hàng',payment:'Thanh toán',discount:'Chiết khấu thanh toán',offset:'Bù trừ công nợ',adjustment:'Điều chỉnh'};
const isDate=d=>/^\d{4}-\d{2}-\d{2}$/.test(String(d||''));
const num=n=>Number(n||0);

// Every supplier with its movements: {key → entries}; stored records give name, contact, opening.
export function buildSupplierIndex(s){
  const entries=new Map(),names=new Map(),stored=new Map();
  const bucket=key=>{let b=entries.get(key);if(!b){b=[];entries.set(key,b)}return b};
  const name=(key,value)=>{if(!names.has(key)&&value)names.set(key,String(value).trim())};
  for(const r of s.suppliers||[]){const k=fold(r.name);if(!k)continue;stored.set(k,r);name(k,r.name)}
  for(const d of s.inventoryDocs||[]){
    if(d.reason!=='Nhập mua hàng'||!d.supplier||!isPosted(d))continue;/* phiếu đã huỷ: isPosted = false */const k=fold(d.supplier);name(k,d.supplier);
    bucket(k).push({id:d.id,type:'purchase',date:d.date,t:d.soldAt||d.createdAt||'',no:d.docNo||'',amount:(d.lines||[]).reduce((n,l)=>n+num(l.qty)*num(l.unitCost)-num(l.discount),0),note:d.note||''});
  }
  for(const v of s.cashVouchers||[]){
    if(v.kind!=='payment'||v.reason!=='supplier'||!v.party||v.status==='cancelled')continue;const k=fold(v.party);name(k,v.party);
    bucket(k).push({id:v.id,type:'payment',date:v.date,t:v.createdAt||'',no:v.no||'',amount:-num(v.amount),note:v.note||''});
  }
  for(const e of s.supplierEntries||[]){if(e.status==='cancelled')continue;name(e.supplierKey,e.supplierName);bucket(e.supplierKey).push({id:e.id,type:e.type,date:e.date,t:e.createdAt||'',no:e.docNo||'',amount:num(e.amount),note:e.reason||'',customerId:e.customerId||''})}
  const keys=new Set([...entries.keys(),...stored.keys()]);
  return {keys,names,stored,entries};
}

// One row per supplier. from/to (yyyy-mm-dd) limit the period; without them it is all time.
export function supplierRows(s,from='',to=''){
  const idx=buildSupplierIndex(s),rows=[];
  for(const key of idx.keys){
    const rec=idx.stored.get(key),all=(idx.entries.get(key)||[]).slice().sort((a,b)=>a.date.localeCompare(b.date)||String(a.t).localeCompare(String(b.t)));
    const opening0=num(rec?.openingPayable);
    const before=from?all.filter(e=>e.date<from):[];
    const period=all.filter(e=>(!from||e.date>=from)&&(!to||e.date<=to));
    const opening=opening0+before.reduce((n,e)=>n+e.amount,0);
    const of=t=>period.filter(e=>e.type===t).reduce((n,e)=>n+e.amount,0);
    const increase=period.filter(e=>e.amount>0).reduce((n,e)=>n+e.amount,0),decrease=-period.filter(e=>e.amount<0).reduce((n,e)=>n+e.amount,0);
    rows.push({key,name:idx.names.get(key)||key,code:rec?.code||'',phone:rec?.phone||'',address:rec?.address||'',stored:!!rec,openingKho:rec?.openingKho||'',
      last:all.at(-1)?.date||'',opening,increase,decrease,closing:opening+increase-decrease,
      purchases:of('purchase'),paid:-of('payment'),offset:-of('offset'),list:all});
  }
  return rows.sort((a,b)=>String(a.code||'zz').localeCompare(String(b.code||'zz'))||a.name.localeCompare(b.name,'vi'));
}

// Amount owed to one supplier right now (all entries).
export function supplierBalance(s,key){
  const idx=buildSupplierIndex(s);return num(idx.stored.get(key)?.openingPayable)+(idx.entries.get(key)||[]).reduce((n,e)=>n+e.amount,0);
}

function assertOpen(s,date){
  const through=s.periodClose?.through;
  if(through&&date<=through)throw Error(`Sổ đã chốt đến ${through.split('-').reverse().join('/')}: không ghi phiếu trong kỳ đó.`);
}
function nextNo(s,prefix){
  const used=(s.supplierEntries||[]).map(e=>String(e.docNo||'')).filter(x=>x.startsWith(prefix)).map(x=>Number(x.slice(prefix.length))||0);
  return prefix+String(Math.max(0,...used)+1).padStart(5,'0');
}

// Create or update a supplier record (contact and opening payable).
export function saveSupplier(s,{name,phone='',address='',openingPayable=0,code='',openingKho},id){
  const clean=String(name||'').trim(),key=fold(clean);
  if(!key)throw Error('Nhập tên nhà cung cấp.');
  if(!Number.isSafeInteger(Number(openingPayable)))throw Error('Nợ đầu kỳ phải là số nguyên đồng.');
  s.suppliers??=[];
  const found=s.suppliers.find(r=>fold(r.name)===key);
  if(found){Object.assign(found,{name:clean,phone:String(phone).trim(),address:String(address).trim(),openingPayable:Number(openingPayable)});if(openingKho!==undefined){if(openingKho)found.openingKho=openingKho;else delete found.openingKho}return found}
  const used=s.suppliers.map(r=>Number(String(r.code||'').replace(/\D/g,''))||0);
  const free=code&&!s.suppliers.some(r=>r.code===code);
  const rec={id,code:free?code:'NCC'+String(Math.max(0,...used)+1).padStart(3,'0'),name:clean,phone:String(phone).trim(),address:String(address).trim(),openingPayable:Number(openingPayable),...(openingKho?{openingKho}:{}),createdAt:new Date().toISOString()};
  s.suppliers.push(rec);return rec;
}

// Điều chỉnh tăng / giảm nợ phải trả.
export function postSupplierAdjustment(s,{name,date,amount,increase,reason,at=''},id){
  const key=fold(name),value=Number(amount);
  if(!key)throw Error('Chọn nhà cung cấp.');
  if(!isDate(date))throw Error('Nhập ngày hợp lệ.');
  assertOpen(s,date);
  if(!Number.isSafeInteger(value)||value<=0)throw Error('Số tiền phải là số nguyên đồng lớn hơn 0.');
  if(!String(reason||'').trim())throw Error('Nhập lý do điều chỉnh.');
  s.supplierEntries??=[];
  const e={id,docNo:nextNo(s,'CN'),supplierKey:key,supplierName:String(name).trim(),date,type:'adjustment',amount:increase?value:-value,reason:String(reason).trim(),createdAt:new Date().toISOString(),...(at?{soldAt:at}:{})};
  s.supplierEntries.push(e);return e;
}

// Chiết khấu thanh toán NCC cho mình: giảm nợ phải trả, không chi tiền (số phiếu CKN…).
export function postSupplierDiscount(s,{name,date,amount,reason},id){
  const key=fold(name),value=Number(amount);
  if(!key)throw Error('Chọn nhà cung cấp.');
  if(!isDate(date))throw Error('Nhập ngày hợp lệ.');
  assertOpen(s,date);
  if(!Number.isSafeInteger(value)||value<=0)throw Error('Số tiền phải là số nguyên đồng lớn hơn 0.');
  s.supplierEntries??=[];
  s.supplierEntries.push({id,docNo:nextNo(s,'CKN'),supplierKey:key,supplierName:String(name).trim(),date,type:'discount',amount:-value,reason:String(reason||'').trim()||'Chiết khấu thanh toán',createdAt:new Date().toISOString()});
}

// Bù trừ: cùng một số tiền vừa giảm nợ phải trả cho nhà cung cấp, vừa giảm nợ phải thu của khách.
// totals: {owed, due} = tổng nợ NCC và tổng nợ khách trên mọi kho (bản gộp); không có thì tính trong sổ này.
export function postSupplierOffset(s,{name,customerId,date,amount,note=''},id,totals=null){
  const key=fold(name),value=Number(amount),customer=(s.customers||[]).find(c=>c.id===customerId);
  if(!key)throw Error('Chọn nhà cung cấp.');
  if(!customer)throw Error('Chọn khách hàng để bù trừ.');
  if(!isDate(date))throw Error('Nhập ngày hợp lệ.');
  assertOpen(s,date);
  if(!Number.isSafeInteger(value)||value<=0)throw Error('Số tiền bù trừ phải là số nguyên đồng lớn hơn 0.');
  const owed=totals?.owed??supplierBalance(s,key),due=totals?.due??customerMetrics(s,customer).currentDebt;
  if(owed<=0)throw Error(`${name} hiện không còn nợ phải trả để bù trừ.`);
  if(due<=0)throw Error(`${customer.name} hiện không còn nợ để bù trừ.`);
  if(value>Math.min(owed,due))throw Error(`Bù trừ tối đa ${new Intl.NumberFormat('vi-VN').format(Math.min(owed,due))} ₫ (NCC còn nợ ${new Intl.NumberFormat('vi-VN').format(owed)} ₫, khách còn nợ ${new Intl.NumberFormat('vi-VN').format(due)} ₫).`);
  const docNo=nextNo(s,'BT');
  s.supplierEntries??=[];
  s.supplierEntries.push({id,docNo,supplierKey:key,supplierName:String(name).trim(),customerId,date,type:'offset',amount:-value,reason:String(note).trim()||'Bù trừ công nợ',createdAt:new Date().toISOString()});
  s.ledger.push({id:id+'-ledger',customerId,orderId:id,orderNo:docNo,date,amount:-value,type:'debt_offset',description:`Bù trừ với NCC ${String(name).trim()}`});
  return docNo;
}

// Sửa một điều chỉnh (DC NCC) hoặc bù trừ (BT): ngày, số tiền, tăng / giảm (điều chỉnh), diễn giải.
// Bù trừ: dòng giảm nợ khách đi kèm được sửa theo; totals {owed, due} (tổng mọi kho, đang gồm phiếu này)
// giới hạn số tiền như khi lập phiếu.
export function reviseSupplierEntry(s,id,{date,amount,increase=false,note='',kho=''},{by='',totals=null}={}){
  const e=(s.supplierEntries||[]).find(x=>x.id===id);
  if(!e)throw Error('Không tìm thấy phiếu (có thể đã bị xoá ở nơi khác).');
  if(e.status==='cancelled')throw Error('Phiếu đã huỷ, không sửa được.');
  if(!isDate(date))throw Error('Nhập ngày hợp lệ.');
  assertOpen(s,e.date);assertOpen(s,date);
  const value=Number(amount);if(!Number.isSafeInteger(value)||value<=0)throw Error('Số tiền phải là số nguyên đồng lớn hơn 0.');
  if(e.type==='offset'){
    const old=-num(e.amount);
    if(totals){const max=Math.min(num(totals.owed)+old,num(totals.due)+old);if(value>max)throw Error(`Bù trừ tối đa ${new Intl.NumberFormat('vi-VN').format(Math.max(0,max))} ₫.`)}
    e.amount=-value;
    for(const l of s.ledger||[])if(l.orderId===id){l.amount=-value;l.date=date}
  }else if(e.type==='adjustment')e.amount=increase?value:-value;
  else if(e.type==='discount')e.amount=-value;
  else throw Error('Chỉ sửa được phiếu điều chỉnh, chiết khấu và bù trừ. Mua hàng và thanh toán sửa ở chứng từ gốc.');
  if(kho)e.kho=kho;
  Object.assign(e,{date,reason:String(note).trim()||e.reason,editedAt:new Date().toISOString(),...(by?{editedBy:by}:{})});
  return e;
}

// Xoá một điều chỉnh hoặc bù trừ (có lý do). Mua hàng và thanh toán sửa ở chứng từ gốc.
export function deleteSupplierEntry(s,id,{reason,by='',at=new Date().toISOString()}){
  const entry=(s.supplierEntries||[]).find(e=>e.id===id);
  if(!entry)throw Error('Không tìm thấy phiếu.');
  if(!String(reason||'').trim())throw Error('Cần ghi lý do xoá.');
  assertOpen(s,entry.date);
  s.supplierEntries=s.supplierEntries.filter(e=>e.id!==id);
  s.ledger=(s.ledger||[]).filter(e=>e.orderId!==id);
  s.deletedDocs=[...(s.deletedDocs||[]),{id:'deleted-'+id,kind:'supplier_entry',docNo:entry.docNo,date:entry.date,total:Math.abs(num(entry.amount)),reason:String(reason).trim(),by,at,data:structuredClone(entry)}];
}

// Gộp nhà cung cấp của nhiều kho: một dòng mỗi NCC, cuối kỳ từng kho và tổng; mỗi phát sinh
// mang theo kho của nó.
export function supplierAllRows(spaces,from='',to=''){
  const map=new Map();
  for(const sp of spaces){
    for(const r of supplierRows(sp.data||{},from,to)){
      let m=map.get(r.key);
      if(!m){m={key:r.key,name:r.name,code:'',phone:'',address:'',last:'',opening:0,increase:0,decrease:0,closing:0,purchases:0,paid:0,offset:0,per:{},list:[]};map.set(r.key,m)}
      if(!m.code&&r.code)m.code=r.code;if(!m.phone&&r.phone)m.phone=r.phone;if(!m.address&&r.address)m.address=r.address;
      if(r.last>m.last)m.last=r.last;
      for(const k of ['opening','increase','decrease','closing','purchases','paid','offset'])m[k]+=r[k];
      // Sổ chung (ẩn): mỗi phiếu tính vào kho ghi trên phiếu; nợ đầu kỳ nhập tay tính vào kho mặc định.
      const bucket=kid=>m.per[kid]??={opening:0,increase:0,decrease:0,closing:0,stored:false};
      if(sp.id===COMMON){
        const docs=new Map([...(sp.data?.cashVouchers||[]),...(sp.data?.supplierEntries||[])].map(d=>[d.id,d]));
        const before=r.list.filter(e=>from&&e.date<from).reduce((n,e)=>n+e.amount,0);const ok=r.openingKho||DEFAULT_KHO;bucket(ok).opening+=r.opening-before;if(r.stored)bucket(ok).stored=true; // nợ đầu kỳ nhập tay: kho chọn trên NCC (mặc định Kho giấy)
        for(const e of r.list){const kid=khoOf(docs.get(e.id),COMMON),p=bucket(kid);if(from&&e.date<from)p.opening+=e.amount;else if(!to||e.date<=to){if(e.amount>0)p.increase+=e.amount;else p.decrease-=e.amount}
          m.list.push({...e,space:sp.id,spaceName:khoName(kid),kho:kid})}
      }else{
        const p=bucket(sp.id);p.opening+=r.opening;p.increase+=r.increase;p.decrease+=r.decrease;p.stored=p.stored||r.stored;
        for(const e of r.list)m.list.push({...e,space:sp.id,spaceName:sp.name,kho:sp.id});
      }
    }
  }
  const rows=[...map.values()];
  for(const r of rows)for(const p of Object.values(r.per))p.closing=p.opening+p.increase-p.decrease;
  for(const r of rows)r.list.sort((a,b)=>a.date.localeCompare(b.date)||String(a.t).localeCompare(String(b.t)));
  return rows.sort((a,b)=>String(a.code||'zz').localeCompare(String(b.code||'zz'))||a.name.localeCompare(b.name,'vi'));
}
