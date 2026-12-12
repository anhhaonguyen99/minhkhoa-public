// Period close ("Chốt sổ theo kỳ"). Documents dated on or before `through` leave the
// warehouse snapshot for the mk_archive table. What they left behind is carried forward:
//  - stock: one "Số dư chuyển kỳ" receipt (and one issue for negative pallets) dated
//    `through`, one line per pallet, in the original pallet order so FIFO is unchanged;
//    the products' own opening stock is folded into it;
//  - customer debt: added to customer.openingDebt;
//  - cash: added to account.openingBalance;
//  - supplier debt (purchases / payments that leave): added to supplier.openingPayable.
// applyClose/applyReopen compare every balance after the closing date before and after
// the change and refuse to continue if anything differs.
import {palletLedger} from './warehouse.js';
import {LOOSE_STOCK} from './commerce-actions.js';
import {isPosted,ADJUSTMENT} from './approval.js';
import {buildSupplierIndex,supplierBalance,fold} from './supplier-debt.js';

export const CARRY_REASON='Số dư chuyển kỳ';
// collection, archive kind, number field
export const ARCHIVE_KINDS=[['orders','order','orderNo'],['inventoryDocs','inventory','docNo'],['cashVouchers','cash_voucher','no'],['cashEntries','cash_entry',''],['ledger','ledger','orderNo'],['debtAdjustments','debt_adjustment','docNo']];
export const KIND_LABEL={order:'Hoá đơn bán',inventory:'Phiếu nhập/xuất',cash_voucher:'Phiếu thu/chi',cash_entry:'Bút toán quỹ',ledger:'Bút toán công nợ',debt_adjustment:'Điều chỉnh công nợ'};
export const closedThrough=s=>s?.periodClose?.through||'';
export const dmy=d=>d?d.slice(8,10)+'/'+d.slice(5,7)+'/'+d.slice(0,4):'';
const DATE=/^\d{4}-\d{2}-\d{2}$/;
const near=(a,b)=>Math.abs(Number(a)-Number(b))<1e-6;

export function lastDayOfPreviousMonth(today){const d=new Date(today+'T12:00:00Z');d.setUTCDate(0);return d.toISOString().slice(0,10)}
export function dayAfter(date){const d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+1);return d.toISOString().slice(0,10)}

// Balances that must not change when documents up to the closing date are archived.
export function fingerprint(s){
  const stock={},debt={},cash={},supplier={};
  for(const p of s.products||[]){if(p.trackStock===false)continue;const b=palletLedger(s,p).balances;stock[p.id]=Object.fromEntries([...b].filter(([,q])=>!near(q,0)))}
  for(const c of s.customers||[])debt[c.id]=Number(c.openingDebt||0)+(s.ledger||[]).filter(e=>e.customerId===c.id).reduce((n,e)=>n+Number(e.amount||0),0);
  for(const a of s.cashAccounts||[])cash[a.id]=Number(a.openingBalance||0)+(s.cashEntries||[]).filter(e=>e.accountId===a.id).reduce((n,e)=>n+Number(e.amount||0),0);
  const idx=buildSupplierIndex(s);for(const k of idx.keys)supplier[k]=supplierBalance(s,k);
  return {stock,debt,cash,supplier};
}
export function compareFingerprints(a,b,s){
  const name=(list,id,f)=>{const x=(s[list]||[]).find(r=>r.id===id);return x?f(x):id};
  const out=[];
  for(const id of new Set([...Object.keys(a.stock),...Object.keys(b.stock)])){const x=a.stock[id]||{},y=b.stock[id]||{};for(const code of new Set([...Object.keys(x),...Object.keys(y)]))if(!near(x[code]||0,y[code]||0))out.push(`Tồn ${name('products',id,p=>p.code)} pallet ${code}: ${x[code]||0} → ${y[code]||0}`)}
  for(const id of new Set([...Object.keys(a.debt),...Object.keys(b.debt)]))if(!near(a.debt[id]||0,b.debt[id]||0))out.push(`Nợ ${name('customers',id,c=>c.name)}: ${a.debt[id]||0} → ${b.debt[id]||0}`);
  for(const k of new Set([...Object.keys(a.supplier||{}),...Object.keys(b.supplier||{})]))if(!near(a.supplier?.[k]||0,b.supplier?.[k]||0))out.push(`Nợ NCC ${k}: ${a.supplier?.[k]||0} → ${b.supplier?.[k]||0}`);
  for(const id of new Set([...Object.keys(a.cash),...Object.keys(b.cash)]))if(!near(a.cash[id]||0,b.cash[id]||0))out.push(`Quỹ ${name('cashAccounts',id,x=>x.name)}: ${a.cash[id]||0} → ${b.cash[id]||0}`);
  return out;
}

// Highest number used per prefix, so new documents continue after the archived ones.
function numberFloors(s,archived){
  const floors={...(s.periodClose?.floors||{})},bump=(key,n)=>{if(n>0)floors[key]=Math.max(Number(floors[key]||0),n)};
  for(const d of archived.inventoryDocs){const m=/^(KK|KKN|KKX|PN|PX|TH)(\d+)$/.exec(d.docNo||'');if(m)bump(m[1],Number(m[2]))}
  for(const d of archived.debtAdjustments){const m=/^(CK|DC|KC)(\d+)$/.exec(d.docNo||'');if(m)bump(m[1],Number(m[2]))}
  for(const o of archived.orders){const m=/^(HDG|HDN|HDK)(\d+)/.exec(o.orderNo||'');if(m)bump(m[1],Number(m[2]))}
  // Cash vouchers and BH sales are numbered by count: carry the archived count forward.
  floors.CV=Math.max(Number(floors.CV||0)+archived.cashVouchers.length,...archived.cashVouchers.map(v=>Number(/^(?:PT|PC)(\d+)$/.exec(v.no||'')?.[1]||0)));
  floors.BH=Number(floors.BH||0)+archived.orders.length;
  return floors;
}

// "Đã từng thấy": ngày mua đầu / cuối của từng khách, ngày nhập / bán đầu và cuối của từng mã hàng, mã có
// tồn đầu kỳ. Lưu trong periodClose.seen để trang Tổng quan còn nhận ra khách / mã không phải "mới" và
// tính khách / mã "dừng" khi hoá đơn cũ đã rời khỏi dữ liệu (không cần đọc kho lưu trữ). Cộng dồn qua các kỳ.
//   customers[id] = [ngày mua đầu, ngày mua cuối]; products[id] = [ngày đầu, ngày bán cuối, có tồn đầu kỳ 0/1]
export function seenOf(s,archived){
  const prev=s.periodClose?.seen||{},customers={...(prev.customers||{})},products={...(prev.products||{})};
  const isReturn=d=>!!(d.returnOrderId||d.returnSource);
  const touchC=(id,date)=>{if(!id)return;const x=customers[id]?[...customers[id]]:[date,date];if(date<x[0])x[0]=date;if(date>x[1])x[1]=date;customers[id]=x};
  const touchP=(id,date,sale)=>{if(!id)return;const x=products[id]?[...products[id]]:[date,'',0];if(date<x[0])x[0]=date;if(sale&&date>x[1])x[1]=date;products[id]=x};
  for(const o of archived.orders){if(o.status==='cancelled'||!o.date)continue;touchC(o.customerId,o.date);for(const l of o.lines||[])touchP(l.productId,o.date,true)}
  for(const d of archived.inventoryDocs){if(!d.date||d.type!=='receipt'||isReturn(d)||d.periodCarry||d.status==='cancelled')continue;for(const l of d.lines||[])touchP(l.productId,d.date,false)}
  for(const p of s.products||[])if(p.trackStock!==false&&Number(p.openingStock||0)){const x=products[p.id]?[...products[p.id]]:['','',0];x[2]=1;products[p.id]=x}
  return {customers,products};
}

export function closePlan(s,through,today){
  const errors=[],warnings=[];
  if(!DATE.test(through||''))errors.push('Chọn ngày chốt sổ.');
  else{
    if(today&&through>=today)errors.push('Ngày chốt phải trước hôm nay.');
    if(closedThrough(s)&&through<=closedThrough(s))errors.push(`Đã chốt đến ${dmy(closedThrough(s))}. Chọn ngày sau đó.`);
  }
  const archived={},keep={};
  for(const [c] of ARCHIVE_KINDS){archived[c]=(s[c]||[]).filter(r=>r.date&&r.date<=through);keep[c]=(s[c]||[]).filter(r=>!(r.date&&r.date<=through))}
  const pending=archived.inventoryDocs.filter(d=>d.reason===ADJUSTMENT&&!isPosted(d));
  if(pending.length)errors.push(`Còn ${pending.length} phiếu cân đối chờ duyệt trong kỳ (${pending.slice(0,5).map(d=>d.docNo).join(', ')}). Duyệt hoặc xoá trước khi chốt.`);
  const noDate=ARCHIVE_KINDS.flatMap(([c])=>(s[c]||[]).filter(r=>!DATE.test(r.date||'')));
  if(noDate.length)warnings.push(`${noDate.length} chứng từ không có ngày hợp lệ sẽ được giữ lại trong kỳ đang dùng.`);
  const total=ARCHIVE_KINDS.reduce((n,[c])=>n+archived[c].length,0);
  if(DATE.test(through||'')&&!total)errors.push('Không có chứng từ nào đến ngày '+dmy(through)+'.');
  const archivedOrders=new Set(archived.orders.map(o=>o.id));
  const laterReturns=keep.inventoryDocs.filter(d=>d.returnOrderId&&archivedOrders.has(d.returnOrderId));
  if(laterReturns.length)warnings.push(`${laterReturns.length} phiếu trả hàng sau ngày chốt của hoá đơn trong kỳ vẫn giữ nguyên.`);
  // Carried balances
  const stock=[];
  for(const p of s.products||[]){
    if(p.trackStock===false)continue;
    const {balances,firstDate}=palletLedger(s,p,through);
    for(const [code,qty] of balances)if(!near(qty,0))stock.push({productId:p.id,code,qty,firstDate:firstDate.get(code)||''});
  }
  const debt={},cash={};
  for(const e of archived.ledger)debt[e.customerId]=(debt[e.customerId]||0)+Number(e.amount||0);
  for(const e of archived.cashEntries)cash[e.accountId]=(cash[e.accountId]||0)+Number(e.amount||0);
  const counts=Object.fromEntries(ARCHIVE_KINDS.map(([c,kind])=>[kind,archived[c].length]).filter(([,n])=>n));
  const totals={sales:archived.orders.reduce((n,o)=>n+Number(o.total||0),0),pallets:stock.length,stockQty:stock.reduce((n,x)=>n+x.qty,0),debt:Object.values(debt).reduce((n,x)=>n+x,0),cash:Object.values(cash).reduce((n,x)=>n+x,0)};
  return {through,errors,warnings,archived,counts,total,totals,carry:{stock,debt,cash},floors:numberFloors(s,archived),seen:seenOf(s,archived)};
}

const intAmount=v=>{const n=Math.round(Number(v||0));return Number.isSafeInteger(n)?n:0};
export function archiveRows(plan){
  const rows=[];
  for(const [c,kind,field] of ARCHIVE_KINDS)for(const d of plan.archived[c]){
    const amount=kind==='order'?d.total:kind==='inventory'?(d.creditAmount??(d.lines||[]).reduce((n,l)=>n+Number(l.qty||0)*Number(l.unitCost||0)-Number(l.discount||0),0)):d.amount;
    rows.push({kind,doc_id:d.id,doc_no:String((field&&d[field])||''),doc_date:d.date,customer_id:d.customerId||'',amount:intAmount(amount),data:d});
  }
  return rows;
}

// mk_history rows for closed sales, so customer/product history keeps showing them.
export function closedSalesHistory(s,orders){
  const products=new Map((s.products||[]).map(p=>[p.id,p])),customers=new Map((s.customers||[]).map(c=>[c.id,c]));
  return orders.filter(o=>o.orderNo).map(o=>{
    const m=/^(.*?)\.(\d+)$/.exec(String(o.orderNo)),c=customers.get(o.customerId);
    return {invoice_no:m?m[1]:String(o.orderNo),version:m?Number(m[2]):0,sold_at:o.soldAt||o.date+'T12:00:00+07:00',customer_code:c?.code||'',customer_name:c?.name||'',customer_id:o.customerId||'',note:o.note||'',total:intAmount(o.total),invoice_total:intAmount(o.total),split:false,
      lines:(o.lines||[]).map(l=>{const p=products.get(l.productId)||{};return {productId:l.productId,code:p.code||'',name:l.label||p.printName||p.name||'',group:p.group||'',unit:p.unit||'',qty:Number(l.qty||0),price:Number(l.unitPrice||0),amount:Number(l.qty||0)*Number(l.unitPrice||0),note:l.note||''}})};
  });
}

function carryDocs(plan,periodId){
  const stamp=plan.through.replaceAll('-',''),line=(x,i,type)=>({id:`carry-${periodId}-${type}-${i}`,productId:x.productId,palletCode:x.code,qty:Math.abs(x.qty),unitCost:0,...(x.firstDate?{firstDate:x.firstDate}:{}),...(x.code===LOOSE_STOCK?{noPallet:true}:{})});
  const base={date:plan.through,reason:CARRY_REASON,supplier:'',note:'Số dư tồn kho chuyển từ kỳ đã chốt đến '+dmy(plan.through),status:'posted',periodCarry:periodId};
  const docs=[],plus=plan.carry.stock.filter(x=>x.qty>0),minus=plan.carry.stock.filter(x=>x.qty<0);
  if(plus.length)docs.push({...base,id:`carry-${periodId}-in`,docNo:`SDCK${stamp}`,type:'receipt',lines:plus.map((x,i)=>line(x,i,'in'))});
  if(minus.length)docs.push({...base,id:`carry-${periodId}-out`,docNo:`SDCK${stamp}-AM`,type:'issue',lines:minus.map((x,i)=>line(x,i,'out'))});
  return docs;
}

// Mutates `s`. Returns the period info stored in mk_periods (also used to reopen).
export function applyClose(s,plan,{periodId,at=new Date().toISOString(),by=''}){
  if(plan.errors.length)throw Error(plan.errors.join('\n'));
  const before=fingerprint(s);
  const supplierNames=buildSupplierIndex(s).names;
  // pre: giá trị TUYỆT ĐỐI trước khi chốt, để khôi phục lại được dù lần lưu bị đứt giữa chừng (applyAbort).
  const pre={products:{},customers:{},accounts:{},suppliers:{},supplierNew:[]};
  const restore={products:{},customers:{},accounts:{},suppliers:{},invoiceNumbering:s.invoiceNumbering?structuredClone(s.invoiceNumbering):null,periodClose:s.periodClose?structuredClone(s.periodClose):null};
  for(const [c] of ARCHIVE_KINDS){const ids=new Set(plan.archived[c].map(r=>r.id));if(s[c])s[c]=s[c].filter(r=>!ids.has(r.id))}
  for(const p of s.products||[])if(p.trackStock!==false&&Number(p.openingStock||0)){restore.products[p.id]=Number(p.openingStock);pre.products[p.id]=p.openingStock;p.openingStock=0}
  s.inventoryDocs.push(...carryDocs(plan,periodId));
  for(const c of s.customers||[])if(plan.carry.debt[c.id]){restore.customers[c.id]=plan.carry.debt[c.id];pre.customers[c.id]=c.openingDebt??null;c.openingDebt=Number(c.openingDebt||0)+plan.carry.debt[c.id]}
  // Supplier debt that left with the archived purchases / payments becomes opening payable.
  for(const [k,was] of Object.entries(before.supplier)){
    const lost=was-supplierBalance(s,k);if(near(lost,0))continue;
    s.suppliers??=[];let r=s.suppliers.find(x=>fold(x.name)===k);
    if(!r)pre.supplierNew.push(`sup-carry-${k}`);else pre.suppliers[r.id]=r.openingPayable??null;
    if(!r){r={id:`sup-carry-${k}`,code:'',name:supplierNames.get(k)||k,phone:'',address:'',openingPayable:0};s.suppliers.push(r)}
    r.openingPayable=Number(r.openingPayable||0)+lost;restore.suppliers[k]=lost;
  }
  for(const a of s.cashAccounts||[]){
    if(plan.carry.cash[a.id]){restore.accounts[a.id]=plan.carry.cash[a.id];pre.accounts[a.id]=a.openingBalance??null;a.openingBalance=Number(a.openingBalance||0)+plan.carry.cash[a.id]}
    if(plan.archived.cashEntries.some(e=>e.accountId===a.id)||plan.archived.cashVouchers.some(v=>v.accountId===a.id||v.counterAccountId===a.id)||plan.archived.orders.some(o=>o.accountId===a.id)){if(!a.archivedUse)(pre.useFlag??=[]).push(a.id);a.archivedUse=true}
  }
  const cfg=s.invoiceNumbering;
  if(cfg&&(cfg.prefix||Number(cfg.next)>0)){
    const re=cfg.prefix?new RegExp('^'+cfg.prefix+'(\\d+)(?:\\.\\d+)?$'):/^(\d+)$/;
    const used=Math.max(0,...plan.archived.orders.map(o=>Number(re.exec(String(o.orderNo))?.[1]||0)));
    cfg.next=Math.max(Number(cfg.next||0),used+1);
  }
  s.periodClose={periodId,through:plan.through,closedAt:at,by,floors:plan.floors,seen:plan.seen,...(restore.periodClose?{previous:{...restore.periodClose,seen:undefined}}:{})};
  const diff=compareFingerprints(before,fingerprint(s),s);
  if(diff.length)throw Error('Số dư sau khi chốt không khớp, chưa chốt sổ:\n'+diff.slice(0,8).join('\n'));
  return {through:plan.through,counts:plan.counts,totals:plan.totals,carry:{debt:plan.carry.debt,cash:plan.carry.cash,pallets:plan.carry.stock.length},restore,rollback:{pre,fingerprint:before}};
}

// Undo the latest close: put the archived documents back. Mutates `s`.
export function applyReopen(s,period,rows){
  if(s.periodClose?.periodId!==period.id)throw Error('Chỉ mở lại được kỳ chốt gần nhất của kho này.');
  const info=period.info||{},restore=info.restore||{},before=fingerprint(s);
  const counts=info.counts||{},got={};for(const r of rows)got[r.kind]=(got[r.kind]||0)+1;
  for(const [kind,n] of Object.entries(counts))if((got[kind]||0)!==n)throw Error(`Lưu trữ thiếu chứng từ (${KIND_LABEL[kind]||kind}: ${got[kind]||0}/${n}).`);
  s.inventoryDocs=s.inventoryDocs.filter(d=>d.periodCarry!==period.id);
  for(const [id,qty] of Object.entries(restore.products||{})){const p=s.products.find(x=>x.id===id);if(p)p.openingStock=Number(p.openingStock||0)+qty}
  for(const [id,amt] of Object.entries(restore.customers||{})){const c=s.customers.find(x=>x.id===id);if(c)c.openingDebt=Number(c.openingDebt||0)-amt}
  for(const [id,amt] of Object.entries(restore.accounts||{})){const a=s.cashAccounts.find(x=>x.id===id);if(a)a.openingBalance=Number(a.openingBalance||0)-amt}
  for(const [k,amt] of Object.entries(restore.suppliers||{})){const r=(s.suppliers||[]).find(x=>fold(x.name)===k);if(r)r.openingPayable=Number(r.openingPayable||0)-amt}
  for(const [c,kind] of ARCHIVE_KINDS){
    const docs=rows.filter(r=>r.kind===kind).map(r=>r.data).sort((a,b)=>String(a.date).localeCompare(String(b.date)));
    if(!docs.length)continue;const have=new Set((s[c]||[]).map(r=>r.id));
    s[c]=[...docs.filter(d=>!have.has(d.id)),...(s[c]||[])];
  }
  if(restore.periodClose)s.periodClose=restore.periodClose;else delete s.periodClose;
  const diff=compareFingerprints(before,fingerprint(s),s);
  if(diff.length)throw Error('Số dư sau khi mở lại không khớp, chưa mở sổ:\n'+diff.slice(0,8).join('\n'));
  return {restored:rows.length};
}

// Khôi phục một lần chốt DỞ DANG (lưu giữa chừng bị đứt): trả mọi chứng từ còn thiếu từ kho lưu trữ về sổ,
// bỏ phiếu số dư chuyển kỳ, đặt lại số dư đầu kỳ về giá trị trước khi chốt. Chạy lại nhiều lần vẫn đúng
// (idempotent). Cuối cùng đối chiếu số dư với bản chụp trước khi chốt (period.info.rollback.fingerprint).
export function applyAbort(s,period,rows){
  const info=period.info||{},rb=info.rollback,restore=info.restore||{};
  if(!rb?.pre||!rb.fingerprint)throw Error('Kỳ nháp này không có dữ liệu khôi phục. Liên hệ người hỗ trợ, đừng chốt lại.');
  if(s.periodClose?.periodId===period.id)throw Error('Sổ đã lưu theo kỳ này: hãy bấm "Hoàn tất" thay vì khôi phục.');
  const counts=info.counts||{},got={};for(const r of rows)got[r.kind]=(got[r.kind]||0)+1;
  for(const [kind,n] of Object.entries(counts))if((got[kind]||0)!==n)throw Error(`Lưu trữ thiếu chứng từ (${KIND_LABEL[kind]||kind}: ${got[kind]||0}/${n}).`);
  s.inventoryDocs=(s.inventoryDocs||[]).filter(d=>d.periodCarry!==period.id);
  const pre=rb.pre,setBy=(list,map,field)=>{for(const [id,v] of Object.entries(map||{})){const x=(s[list]||[]).find(r=>r.id===id);if(!x)continue;if(v===null)delete x[field];else x[field]=v}};
  setBy('products',pre.products,'openingStock');setBy('customers',pre.customers,'openingDebt');setBy('cashAccounts',pre.accounts,'openingBalance');setBy('suppliers',pre.suppliers,'openingPayable');
  for(const id of pre.supplierNew||[])s.suppliers=(s.suppliers||[]).filter(x=>x.id!==id);
  for(const id of pre.useFlag||[]){const a=(s.cashAccounts||[]).find(x=>x.id===id);if(a)delete a.archivedUse}
  for(const [c,kind] of ARCHIVE_KINDS){
    const docs=rows.filter(r=>r.kind===kind).map(r=>r.data).sort((a,b)=>String(a.date).localeCompare(String(b.date)));
    if(!docs.length)continue;const have=new Set((s[c]||[]).map(r=>r.id));
    s[c]=[...docs.filter(d=>!have.has(d.id)),...(s[c]||[])];
  }
  if(restore.invoiceNumbering)s.invoiceNumbering=structuredClone(restore.invoiceNumbering);
  if(restore.periodClose)s.periodClose=restore.periodClose;else delete s.periodClose;
  const diff=compareFingerprints(rb.fingerprint,fingerprint(s),s);
  if(diff.length)throw Error('Số dư sau khi khôi phục không khớp bản chụp trước khi chốt, chưa khôi phục:\n'+diff.slice(0,8).join('\n'));
  return {restored:rows.length};
}
