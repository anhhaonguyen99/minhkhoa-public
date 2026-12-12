// Phiếu nhập mua hàng: tổng tiền (có giảm giá từng dòng), nhập phiếu cũ từ file KiotViet
// "Danh sách chi tiết nhập hàng", xuất ngược lại cùng mẫu, và mở phiếu đã ghi sổ để sửa.
// Mỗi phiếu nhập = một chứng từ kho type 'receipt', reason 'Nhập mua hàng'; mỗi dòng hàng có
// lô (pallet) riêng theo ngày nhập. Công nợ NCC = Σ thành tiền các dòng (supplier-debt.js).
import {fold,findProduct,isPalletCode,isoTime,num,SPACE_LABEL} from './kiot-import.js';
import {codeKey} from './legacy-sales.js';
import {assignReceiptLots,newLotCode} from './commerce-actions.js';
import {prepareWarehouse,isPosted} from './approval.js';

export const PURCHASE='Nhập mua hàng';
export const isPurchase=d=>d?.type==='receipt'&&d.reason===PURCHASE&&!d.returnOrderId&&!d.returnSource;
const n=v=>Number(v||0);
// Thành tiền một dòng = SL × giá nhập − giảm giá.
export const lineAmount=l=>n(l.qty)*n(l.unitCost)-n(l.discount);
export function purchaseTotals(doc){
  const lines=doc?.lines||[];
  const goods=lines.reduce((s,l)=>s+n(l.qty)*n(l.unitCost),0),discount=lines.reduce((s,l)=>s+n(l.discount),0);
  return {items:new Set(lines.map(l=>l.productId).filter(Boolean)).size,qty:lines.reduce((s,l)=>s+n(l.qty),0),goods,discount,total:goods-discount};
}
export const statusText=d=>d.status==='cancelled'?'Đã hủy':d.status==='pending'?'Chờ duyệt':isPosted(d)?'Đã nhập hàng':'Nháp';

// ---- file KiotViet ------------------------------------------------------------------------
const COLUMNS={
  no:['Mã nhập hàng','Mã phiếu nhập'],time:['Thời gian','Ngày nhập'],supplierCode:['Mã nhà cung cấp','Mã NCC'],supplierName:['Tên nhà cung cấp','Nhà cung cấp'],
  total:['Tổng tiền hàng'],note:['Ghi chú'],status:['Trạng thái'],code:['Mã hàng'],name:['Tên hàng'],unit:['ĐVT','Đơn vị tính'],
  lineNote:['Ghi chú hàng hóa','Ghi chú hàng hoá'],discount:['Giảm giá'],price:['Giá nhập','Đơn giá'],amount:['Thành tiền'],qty:['Số lượng']
};
export const EXPORT_HEAD=['Mã nhập hàng','Thời gian','Mã nhà cung cấp','Tên nhà cung cấp','Tổng tiền hàng','Ghi chú','Tổng số lượng','Tổng số mặt hàng','Trạng thái','Mã hàng','Tên hàng','ĐVT','Ghi chú hàng hóa','Giảm giá','Giá nhập','Thành tiền','Số lượng'];

export function parsePurchaseFile(aoa){
  const head=(aoa[0]||[]).map(h=>fold(h)),col={};
  for(const [k,names] of Object.entries(COLUMNS))col[k]=head.findIndex(h=>names.some(x=>fold(x)===h));
  const missing=['no','time','code','qty'].filter(k=>col[k]<0);
  if(missing.length)throw Error('File không đúng mẫu danh sách chi tiết nhập hàng (thiếu cột: '+missing.map(k=>COLUMNS[k][0]).join(', ')+').');
  const get=(r,k)=>col[k]>=0?r[col[k]]:null,docs=new Map();let cancelled=0,drafts=0,badRows=0;
  for(const r of aoa.slice(1)){
    const no=String(get(r,'no')??'').trim();if(!no)continue;
    const status=String(get(r,'status')??'');
    if(/hủy|huỷ/i.test(status)){cancelled++;continue}
    if(/tạm|tam/i.test(fold(status))&&!/nhap hang/.test(fold(status))){drafts++;continue}
    const at=isoTime(get(r,'time')),code=String(get(r,'code')??'').trim(),qty=num(get(r,'qty'));
    if(!at||!code||!(qty>0)){badRows++;continue}
    let d=docs.get(no);
    if(!d){d={no,at,date:at.slice(0,10),supplierCode:String(get(r,'supplierCode')??'').trim(),supplier:String(get(r,'supplierName')??'').trim()||'Nhà cung cấp lẻ',note:String(get(r,'note')??'').trim(),fileTotal:Math.round(num(get(r,'total'))),lines:[]};docs.set(no,d)}
    d.lines.push({code,name:String(get(r,'name')??'').trim()||code,unit:String(get(r,'unit')??'').trim(),note:String(get(r,'lineNote')??'').trim(),qty,price:Math.round(num(get(r,'price'))),discount:Math.round(num(get(r,'discount')))});
  }
  const list=[...docs.values()].sort((a,b)=>a.at.localeCompare(b.at));
  return {docs:list,cancelled,drafts,badRows,from:list[0]?.date||'',to:list.at(-1)?.date||'',total:list.reduce((s,d)=>s+d.lines.reduce((t,l)=>t+l.qty*l.price-l.discount,0),0)};
}

const SPACES=['giay','nep','khac'];
// Kho của một dòng: nơi đã có mã hàng (giấy trước); mã lạ đoán theo tên (nẹp / giấy / khác).
function lineSpace(states,line){
  if(isPalletCode(line.code))return 'giay';
  const key=codeKey(line.code);
  for(const s of SPACES)if(states[s]&&findProduct(states[s],key))return s;
  const t=fold(line.name+' '+line.code);
  return /\bnep\b|nẹp/.test(t)?'nep':/giay|^g[\s\d]/.test(t)?'giay':'khac';
}

// Plan per warehouse. states: {giay,nep,khac}.
// only: nhập toàn bộ vào một kho (kho đang mở), không chia theo mã hàng.
export function planPurchases(states,parsed,{from='',only=''}={}){
  const parts=Object.fromEntries(SPACES.map(s=>[s,{space:s,docs:[],products:new Map(),total:0,qty:0}]));
  const skipped={early:[],existing:[],closed:[]};
  for(const r of parsed.docs){
    if(from&&r.date<from){skipped.early.push(r.no);continue}
    const bySpace=new Map();for(const l of r.lines){const s=only&&states[only]?only:lineSpace(states,l);if(!bySpace.has(s))bySpace.set(s,[]);bySpace.get(s).push(l)}
    for(const [s,lines] of bySpace){
      const state=states[s],part=parts[s];if(!state)continue;
      const docNo=bySpace.size>1?`${r.no}-${s.toUpperCase()}`:r.no;
      if((state.inventoryDocs||[]).some(d=>d.docNo===docNo)){skipped.existing.push(docNo);continue}
      const through=state.periodClose?.through;if(through&&r.date<=through){skipped.closed.push(docNo);continue}
      for(const l of lines){const pk=codeKey(l.code);if(!part.products.has(pk))part.products.set(pk,{key:pk,code:l.code,name:l.name,unit:l.unit,existingId:findProduct(state,pk)?.id||''})}
      part.docs.push({...r,docNo,lines});part.total+=lines.reduce((t,l)=>t+l.qty*l.price-l.discount,0);part.qty+=lines.reduce((t,l)=>t+l.qty,0);
    }
  }
  for(const p of Object.values(parts))p.products=[...p.products.values()];
  return {parts,skipped};
}

export function applyPurchases(state,part,{makeId,batchId,source}){
  state.products??=[];state.inventoryDocs??=[];
  const ids=new Map();let createdProducts=0,docs=0,total=0;
  for(const p of part.products){
    let id=p.existingId||findProduct(state,p.key)?.id;
    if(!id){const pallet=isPalletCode(p.code);id=makeId('p');state.products.push({id,type:'Hàng hóa',group:pallet?'Khác':part.space==='giay'?'Giấy':part.space==='nep'?'Nẹp':'Khác',code:p.code,name:p.name||p.code,unit:p.unit||(pallet?'CÁI':'TỜ'),purchasePrice:0,openingStock:0,reorder:0,defaultPrice:0,...(pallet?{trackStock:false}:{})});createdProducts++}
    ids.set(p.key,id);
  }
  for(const r of part.docs){
    if(state.inventoryDocs.some(d=>d.docNo===r.docNo))continue;
    const products=new Map(state.products.map(p=>[p.id,p]));
    const lines=assignReceiptLots(state,r.lines.map(l=>{const productId=ids.get(codeKey(l.code)),p=products.get(productId);
      return {id:makeId('l'),productId,qty:l.qty,unitCost:l.price,...(l.discount?{discount:l.discount}:{}),...(l.note?{note:l.note}:{}),...(l.name&&p&&l.name!==p.name?{label:l.name}:{})}}),r.date);
    const doc=prepareWarehouse({id:makeId('pn'),docNo:r.docNo,type:'receipt',reason:PURCHASE,date:r.date,soldAt:r.at,createdAt:r.at,supplier:r.supplier,supplierCode:r.supplierCode,note:r.note,lines,importBatch:batchId,importSource:source,legacySource:'KiotViet'});
    state.inventoryDocs.push(doc);docs++;total+=purchaseTotals(doc).total;
  }
  return {docs,total,createdProducts};
}

// "Xoá lần nhập này".
export function undoPurchases(state,batchId){
  const before=(state.inventoryDocs||[]).length;
  state.inventoryDocs=(state.inventoryDocs||[]).filter(d=>!(d.importBatch===batchId&&d.legacySource==='KiotViet'&&isPurchase(d)));
  return before-state.inventoryDocs.length;
}

// Rows for an Excel file in the KiotViet layout (one row per line).
export function exportRows(state,{from='',to=''}={}){
  const products=new Map((state.products||[]).map(p=>[p.id,p])),rows=[EXPORT_HEAD];
  const docs=(state.inventoryDocs||[]).filter(d=>isPurchase(d)&&(!from||d.date>=from)&&(!to||d.date<=to)).sort((a,b)=>String(b.soldAt||b.createdAt||b.date).localeCompare(String(a.soldAt||a.createdAt||a.date)));
  for(const d of docs){
    const t=purchaseTotals(d),time=d.soldAt||d.createdAt||d.date;
    const v=/T\d/.test(time)&&!Number.isNaN(Date.parse(time))?new Date(Date.parse(time)+7*3600e3).toISOString():''; // giờ VN, dạng dd/mm/yyyy hh:mm:ss như file KiotViet
    const when=v?`${v.slice(8,10)}/${v.slice(5,7)}/${v.slice(0,4)} ${v.slice(11,19)}`:time.split('-').reverse().join('/');
    for(const l of d.lines||[]){const p=products.get(l.productId);
      rows.push([d.docNo,when,d.supplierCode||'',d.supplier||'',t.total,d.note||'',t.qty,t.items,statusText(d),p?.code||'',l.label||p?.printName||p?.name||'',p?.unit||'',l.note||'',n(l.discount),n(l.unitCost),lineAmount(l),n(l.qty)]);
    }
  }
  return rows;
}

// ---- sửa phiếu đã ghi sổ: mở thành một phiếu nháp ở màn hình Nhập hàng ---------------------
export function draftFromDoc(state,docId,makeId){
  const doc=(state.inventoryDocs||[]).find(d=>d.id===docId);if(!doc)throw Error('Không tìm thấy phiếu nhập.');
  if(state.periodClose?.through&&doc.date<=state.periodClose.through)throw Error('Phiếu nằm trong kỳ đã chốt: chỉ xem.');
  if(doc.status==='cancelled')throw Error('Phiếu nhập đã huỷ, không sửa được.');
  state.purchaseDrafts??=[];
  let draft=state.purchaseDrafts.find(d=>d.editOf===docId);
  if(!draft){
    draft={id:makeId('pn-draft'),editOf:docId,editNo:doc.docNo,date:doc.date,supplier:doc.supplier||'',supplierCode:doc.supplierCode||'',reason:doc.reason,note:doc.note||'',
      lines:(doc.lines||[]).map(l=>({id:l.id,productId:l.productId,qty:l.qty,unitCost:l.unitCost??'',discount:l.discount||'',note:l.note||'',...(l.label?{label:l.label}:{})}))};
    state.purchaseDrafts.push(draft);
  }
  state.activePurchaseId=draft.id;return draft;
}

// Confirm a purchase draft (new, or the edit of a posted one). Returns the document.
export const RETAIL_SUPPLIER='Nhà cung cấp lẻ';
export function confirmPurchase(state,draftId,id){
  const draft=state.purchaseDrafts?.find(d=>d.id===draftId);
  if(!draft||!draft.lines.length)throw Error('Phiếu nhập chưa có hàng.');
  if(draft.reason==='Nhập hàng')draft.reason=PURCHASE;
  // Bỏ trống tên NCC khi nhập mua: ghi là Nhà cung cấp lẻ.
  if(draft.reason===PURCHASE&&!String(draft.supplier||'').trim())draft.supplier=RETAIL_SUPPLIER;
  // Mã nhập hàng: bỏ trống thì tự cấp PN tiếp theo; gõ tay thì kiểm tra không trùng.
  const customNo=draft.editOf?'':String(draft.docNo||'').trim().toUpperCase();
  if(customNo){if(!/^[A-Z0-9_.\-\/]{2,30}$/.test(customNo))throw Error('Mã nhập hàng chỉ gồm chữ, số (VD: PN000123).');
    if([...(state.inventoryDocs||[]),...(state.deletedDocs||[])].some(d=>String(d.docNo||'').toUpperCase()===customNo))throw Error(`Mã nhập hàng ${customNo} đã có.`)}
  if((draft.reason===PURCHASE&&!String(draft.supplier||'').trim())||!String(draft.reason||'').trim()||!/^\d{4}-\d{2}-\d{2}$/.test(draft.date))throw Error('Nhập đủ nhà cung cấp, ngày và lý do.');
  const old=draft.editOf?state.inventoryDocs.find(d=>d.id===draft.editOf):null;
  if(draft.editOf&&!old)throw Error('Phiếu gốc không còn (đã bị xoá ở nơi khác).');
  const lines=draft.lines.map(line=>{
    const product=state.products.find(p=>p.id===line.productId),qty=Number(line.qty),unitCost=Number(line.unitCost||0),discount=Number(line.discount||0);
    if(product?.discontinued&&!old)throw Error(`Mã ${product.code} đã ngừng kinh doanh. Bỏ dòng này hoặc bỏ tick “Ngừng kinh doanh” ở trang Hàng hoá.`);
    if(!product||!Number.isFinite(qty)||qty<=0||!Number.isFinite(unitCost)||unitCost<0)throw Error('Chọn mã hàng, số lượng lớn hơn 0 và giá nhập không âm.');
    if(!Number.isFinite(discount)||discount<0||discount>qty*unitCost)throw Error(`Giảm giá dòng ${product.code} phải từ 0 đến thành tiền của dòng.`);
    const note=String(line.note||'').trim();
    return {id:line.id,productId:line.productId,qty,unitCost,...(discount?{discount}:{}),...(note?{note}:{}),...(line.label?{label:line.label}:{})};
  });
  let doc;
  if(old){
    // Same lines keep their lot; new or re-coded lines get a new lot.
    const used=new Set(),prev=new Map((old.lines||[]).map(l=>[l.id,l]));
    const kept=lines.map(l=>{const o=prev.get(l.id);if(o&&o.productId===l.productId)return {...l,palletCode:o.palletCode,noPallet:!!o.noPallet,autoPallet:!!o.autoPallet,...(o.firstDate?{firstDate:o.firstDate}:{})};
      const p=state.products.find(p=>p.id===l.productId);return p?.trackStock===false?{...l,noPallet:true,palletCode:'',autoPallet:false}:{...l,noPallet:false,autoPallet:true,palletCode:newLotCode(state,p,draft.date,used)}});
    doc=prepareWarehouse({...old,date:draft.date,supplier:String(draft.supplier).trim(),supplierCode:String(draft.supplierCode||'').trim(),reason:draft.reason.trim(),note:draft.note||'',lines:kept,editedAt:new Date().toISOString()},old);
    state.inventoryDocs=state.inventoryDocs.map(d=>d.id===old.id?doc:d);
  }else{
    const number=Math.max(Number(state.periodClose?.floors?.['PN']||0),...state.inventoryDocs.filter(d=>/^PN\d{5}$/.test(d.docNo||'')).map(d=>Number(d.docNo.slice(2))))+1;
    // Phiếu nháp cũ (mở ở máy khác / tab khác) xác nhận lại không được trùng id với phiếu đã có.
    const docId=state.inventoryDocs.some(d=>d.id===draft.id)?id('pn'):draft.id;
    doc=prepareWarehouse({id:docId,docNo:customNo||'PN'+String(number).padStart(5,'0'),type:'receipt',date:draft.date,createdAt:new Date().toISOString(),supplier:String(draft.supplier).trim(),supplierCode:String(draft.supplierCode||'').trim(),reason:draft.reason.trim(),note:draft.note||'',lines:assignReceiptLots(state,lines,draft.date)});
    state.inventoryDocs.push(doc);
  }
  state.purchaseDrafts=state.purchaseDrafts.filter(d=>d.id!==draftId);
  state.activePurchaseId=state.purchaseDrafts[0]?.id||'';return doc;
}
export {SPACE_LABEL};

// Giá nhập gần nhất của một mã hàng: dòng có giá > 0 của phiếu nhập mua (không huỷ) mới nhất theo ngày + giờ lập;
// chưa từng nhập thì lấy giá vốn khai trên mã hàng. Không có thì để trống ('').
export function lastPurchaseCost(state,productId){
 if(!productId)return '';
 let best=null,bk='';
 for(const d of state.inventoryDocs||[]){if(!isPurchase(d)||d.status==='cancelled')continue;
  const k=(d.date||'')+' '+String(Date.parse(d.soldAt||d.createdAt||'')||0).padStart(15,'0');if(best!==null&&k<=bk)continue;
  const l=(d.lines||[]).find(l=>l.productId===productId&&Number(l.unitCost)>0);if(l){best=Number(l.unitCost);bk=k}}
 if(best!==null)return best;
 const p=(state.products||[]).find(p=>p.id===productId),v=Number(p?.purchasePrice);return v>0?v:'';
}
