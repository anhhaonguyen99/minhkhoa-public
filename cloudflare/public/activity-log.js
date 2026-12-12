// Sổ nhật ký: turn the record changes of one save into readable log entries
// ({feature, action, summary, detail:{text}}), sent with the save as "~log" ops.
// The server stamps who and when. Drafts, ledger lines, cash entries etc. are not logged
// on their own: they follow the documents that are.
const NF_EN=new Intl.NumberFormat('en-US'),NF_EN3=new Intl.NumberFormat('en-US',{maximumFractionDigits:3}),fmt=n=>NF_EN.format(Math.round(Number(n||0)));
const qty=n=>NF_EN3.format(Number(n||0));
const dmy=d=>d?String(d).slice(8,10)+'/'+String(d).slice(5,7)+'/'+String(d).slice(0,4):'';
const BULK=25;

const isReturn=d=>!!(d?.returnOrderId||d?.returnSource);
function docFeature(d){
  if(isReturn(d))return 'Trả hàng';
  if(d.reason==='Cân đối tồn kho')return 'Cân đối tồn kho';
  if(d.stockAction)return 'Kiểm kho / chuyển pallet';
  return d.type==='receipt'?'Nhập hàng':d.type==='issue'?'Xuất kho':'Chứng từ kho';
}
function linesText(state,lines,{price=true,credit=false}={}){
  const products=new Map((state.products||[]).map(p=>[p.id,p]));
  return (lines||[]).map(l=>{const p=products.get(l.productId),code=p?.code||'?',pallet=l.noPallet?'':l.palletCode?` [${l.palletCode}]`:'';
    return `- ${code}${l.label?' ('+l.label+')':''}${pallet} : ${qty(l.qty)}${price&&l.unitPrice!==undefined?'*'+fmt(l.unitPrice):''}${credit&&l.creditAmount!==undefined?' = '+fmt(l.creditAmount):''}`}).join('\n');
}
const customerName=(state,id)=>(state.customers||[]).find(c=>c.id===id)?.name||'';
const orderTotal=o=>Number(o.total??(o.lines||[]).reduce((n,l)=>n+Number(l.qty)*Number(l.unitPrice),0)-Number(o.discount||0));

function orderEntry(state,before,after){
  const o=after||before,no=o.orderNo,who=customerName(state,o.customerId);
  const body=d=>`Khách: ${customerName(state,d.customerId)||'—'} · ngày ${dmy(d.date)}\nGiá trị: ${fmt(orderTotal(d))}${Number(d.discount)?' (giảm giá '+fmt(d.discount)+')':''}${Number(d.paid)?' · đã thu '+fmt(d.paid):''}\nBao gồm:\n${linesText(state,d.lines)}`;
  if(!before)return {feature:'Hoá đơn',action:'Thêm mới',summary:`Tạo hoá đơn ${no}${who?' – '+who:''}, giá trị ${fmt(orderTotal(after))}`,detail:{text:body(after)}};
  if(!after){const del=(state.deletedDocs||[]).find(x=>x.id==='deleted-'+before.id);return {feature:'Hoá đơn',action:'Xoá',summary:`Huỷ hoá đơn ${no}${who?' – '+who:''}, giá trị ${fmt(orderTotal(before))}${del?.reason?' · lý do: '+del.reason:''}`,detail:{text:body(before)}}}
  return {feature:'Hoá đơn',action:'Cập nhật',summary:`Sửa hoá đơn ${no}${who?' – '+who:''}: ${fmt(orderTotal(before))} → ${fmt(orderTotal(after))}`,detail:{text:`TRƯỚC KHI SỬA\n${body(before)}\n\nSAU KHI SỬA\n${body(after)}`}};
}
function docEntry(state,before,after){
  const d=after||before,feature=docFeature(d),no=d.docNo||d.id,ret=isReturn(d),who=customerName(state,d.customerId)||d.supplier||d.party||'';
  const body=x=>`${who?(ret?'Khách: ':'Đối tác: ')+who+' · ':''}ngày ${dmy(x.date)}${ret?'\nGiảm công nợ: '+fmt(x.creditAmount):''}${x.returnOrderNo?' · trả theo '+x.returnOrderNo:x.refInvoice?' · HĐ gốc '+x.refInvoice:''}${x.note?'\nGhi chú: '+x.note:''}\nBao gồm:\n${linesText(state,x.lines,{price:false,credit:ret})}`;
  if(!before)return {feature,action:'Thêm mới',summary:`Tạo ${feature.toLowerCase()} ${no}${who?' – '+who:''}${ret?', giảm nợ '+fmt(d.creditAmount):''}${d.status==='pending'?' (chờ duyệt)':''}`,detail:{text:body(after)}};
  if(!after){const del=(state.deletedDocs||[]).find(x=>x.id==='deleted-'+before.id);return {feature,action:'Xoá',summary:`Xoá ${feature.toLowerCase()} ${no}${who?' – '+who:''}${del?.reason?' · lý do: '+del.reason:''}`,detail:{text:body(before)}}}
  if(before.status==='pending'&&after.status==='approved')return {feature,action:'Duyệt',summary:`Duyệt ${feature.toLowerCase()} ${no}`,detail:{text:body(after)}};
  return {feature,action:'Cập nhật',summary:`Sửa ${feature.toLowerCase()} ${no}${who?' – '+who:''}`,detail:{text:`TRƯỚC KHI SỬA\n${body(before)}\n\nSAU KHI SỬA\n${body(after)}`}};
}
function voucherEntry(state,before,after){
  const v=after||before,kind=v.kind==='receipt'?'phiếu thu':'phiếu chi',who=customerName(state,v.customerId)||v.party||'';
  const acc=(state.cashAccounts||[]).find(a=>a.id===v.accountId)?.name||'';
  const body=x=>`${x.kind==='receipt'?'Thu':'Chi'} ${fmt(x.amount)} · ngày ${dmy(x.date)}${acc?' · '+acc:''}${who?'\nĐối tượng: '+who:''}${x.note?'\nDiễn giải: '+x.note:''}`;
  if(after&&after.status==='cancelled'&&before?.status!=='cancelled')return {feature:'Thu / Chi',action:'Huỷ',summary:`Huỷ ${kind} ${v.no}${who?' – '+who:''}, ${fmt(v.amount)}${after.cancelReason?' · lý do: '+after.cancelReason:''}`,detail:{text:body(after)}};
  const del=!after?(state.deletedDocs||[]).find(x=>x.id==='deleted-'+before.id):null;
  const action=!before?'Thêm mới':!after?'Xoá':'Cập nhật',verb=!before?'Tạo':!after?'Xoá':'Sửa';
  return {feature:'Thu / Chi',action,summary:`${verb} ${kind} ${v.no}${who?' – '+who:''}, ${fmt(v.amount)}${del?.reason?' · lý do: '+del.reason:''}`,detail:{text:before&&after?`TRƯỚC: ${body(before)}\nSAU: ${body(after)}`:body(v)}};
}
function adjustmentEntry(state,before,after){
  // Phiếu chốt nợ đầu kỳ tự tính lại số bù khi sửa chứng từ cũ: không ghi nhật ký cho việc đó.
  if(before&&after&&after.kind==='anchor'&&before.at===after.at&&before.targetTotal===after.targetTotal&&before.reason===after.reason)return null;
  if((after||before).kind==='anchor'&&!(after||before).holder)return null;
  const d=after||before,label=d.kind==='discount'?'chiết khấu thanh toán':d.kind==='anchor'?`chốt nợ đầu kỳ ${Number(d.targetTotal||0).toLocaleString('vi-VN')} ₫ lúc ${String(d.at||'').replace('T',' ')}`:'điều chỉnh công nợ',who=customerName(state,d.customerId);
  const action=!before?'Thêm mới':!after?'Xoá':'Cập nhật',verb=!before?'Tạo':!after?'Xoá':'Sửa';
  return {feature:'Công nợ',action,summary:`${verb} ${label} ${d.docNo}${who?' – '+who:''}: ${Number(d.amount)>0?'+':''}${fmt(d.amount)}`,detail:{text:`Ngày ${dmy(d.date)} · ${d.reason||''}`}};
}
const FIELDS={customers:{code:'Mã',name:'Tên',phone:'Điện thoại',address:'Địa chỉ',openingDebt:'Nợ đầu kỳ'},products:{code:'Mã',name:'Tên',unit:'ĐVT',group:'Nhóm',defaultPrice:'Giá bán',purchasePrice:'Giá vốn',openingStock:'Tồn đầu',discontinued:'Ngừng kinh doanh'}};
function masterEntry(c,before,after){
  const r=after||before,feature=c==='customers'?'Khách hàng':'Hàng hoá',label=`${r.code||''} ${r.name?'– '+r.name:''}`.trim();
  if(!before)return {feature,action:'Thêm mới',summary:`Thêm ${feature.toLowerCase()} ${label}`,detail:null};
  if(!after)return {feature,action:'Xoá',summary:`Xoá ${feature.toLowerCase()} ${label}`,detail:null};
  const changed=Object.entries(FIELDS[c]).filter(([k])=>JSON.stringify(before[k]??'')!==JSON.stringify(after[k]??'')).map(([k,l])=>`${l}: ${before[k]??''} → ${after[k]??''}`);
  if(!changed.length)return null; // internal fields only (counters, legacy codes…)
  return {feature,action:'Cập nhật',summary:`Sửa ${feature.toLowerCase()} ${label}: ${changed.join('; ').slice(0,300)}`,detail:{text:changed.join('\n')}};
}
function supplierEntry(state,before,after){
  const e=after||before,who=customerName(state,e.customerId),amount=Math.abs(Number(e.amount||0));
  const action=!before?'Thêm mới':!after?'Xoá':'Cập nhật',verb=!before?'Tạo':!after?'Xoá':'Sửa';
  if(e.type==='offset')return {feature:'Công nợ',action,summary:`${verb} phiếu bù trừ ${e.docNo}: NCC ${e.supplierName} ↔ khách ${who||'—'}, ${fmt(amount)}`,detail:{text:`Ngày ${dmy(e.date)}\nGiảm nợ phải trả NCC ${e.supplierName}: ${fmt(amount)}\nGiảm nợ phải thu khách ${who||'—'}: ${fmt(amount)}${e.reason?'\nGhi chú: '+e.reason:''}`}};
  return {feature:'Công nợ',action,summary:`${verb} điều chỉnh công nợ NCC ${e.docNo} – ${e.supplierName}: ${Number(e.amount)>0?'+':'−'}${fmt(amount)}`,detail:{text:`Ngày ${dmy(e.date)} · ${e.reason||''}`}};
}
function supplierRecord(state,before,after){
  const r=after||before,label=`${r.code||''} ${r.name}`.trim();
  if(!before)return {feature:'Nhà cung cấp',action:'Thêm mới',summary:`Thêm nhà cung cấp ${label}, nợ đầu kỳ ${fmt(r.openingPayable)}`,detail:null};
  if(!after)return {feature:'Nhà cung cấp',action:'Xoá',summary:`Xoá nhà cung cấp ${label}`,detail:null};
  const ch=['phone','address','openingPayable'].filter(k=>String(before[k]??'')!==String(after[k]??'')).map(k=>({phone:'Điện thoại',address:'Địa chỉ',openingPayable:'Nợ đầu kỳ'}[k]+': '+(before[k]??'')+' → '+(after[k]??'')));
  return ch.length?{feature:'Nhà cung cấp',action:'Cập nhật',summary:`Sửa nhà cung cấp ${label}: ${ch.join('; ')}`,detail:null}:null;
}
const MAKERS={supplierEntries:supplierEntry,suppliers:supplierRecord,orders:orderEntry,inventoryDocs:docEntry,cashVouchers:voucherEntry,debtAdjustments:adjustmentEntry,customers:(s,b,a)=>masterEntry('customers',b,a),products:(s,b,a)=>masterEntry('products',b,a)};
const NOUN={supplierEntries:'phiếu công nợ NCC',suppliers:'nhà cung cấp',orders:'hoá đơn',inventoryDocs:'chứng từ kho',cashVouchers:'phiếu thu/chi',debtAdjustments:'phiếu công nợ',customers:'khách hàng',products:'mã hàng'};
const numberOf=r=>r.orderNo||r.docNo||r.no||r.code||r.id;

// ops: [{c,i,d}] of one save; prior(c,i) → the row before; state → the state being saved.
export function describeChanges(ops,prior,state){
  const groups=new Map();
  for(const op of ops){
    const make=MAKERS[op.c];if(!make)continue;
    const before=prior(op.c,op.i)||null,after=op.d||null;if(!before&&!after)continue;
    const action=!before?'add':!after?'del':'upd',key=op.c+'|'+action;
    if(!groups.has(key))groups.set(key,[]);groups.get(key).push({c:op.c,before,after});
  }
  const out=[];
  for(const [key,list] of groups){
    const [c,action]=key.split('|');
    if(list.length>BULK){ // imports and bulk edits: one line per kind of change
      const nums=list.map(x=>numberOf(x.after||x.before)),verb={add:'Thêm',del:'Xoá',upd:'Cập nhật'}[action];
      out.push({feature:MAKERS[c]===orderEntry?'Hoá đơn':c==='inventoryDocs'?docFeature((list[0].after||list[0].before)):({cashVouchers:'Thu / Chi',debtAdjustments:'Công nợ',customers:'Khách hàng',products:'Hàng hoá'}[c]),action:{add:'Thêm mới',del:'Xoá',upd:'Cập nhật'}[action],
        summary:`${verb} ${fmt(list.length)} ${NOUN[c]} (${nums.slice(0,3).join(', ')}${list.length>3?', …':''})`,detail:{text:nums.slice(0,500).join(', ')+(nums.length>500?` … và ${fmt(nums.length-500)} mục khác`:'')}});
      continue;
    }
    // Phiếu chuyển sang "Đã huỷ" (huỷ ghi sổ, phiếu còn): ghi là Huỷ, kèm lý do.
    for(const x of list){const e=MAKERS[c](state,x.before,x.after);if(!e)continue;
      if(x.after?.status==='cancelled'&&x.before&&x.before.status!=='cancelled'&&e.action!=='Huỷ'){e.action='Huỷ';e.summary=e.summary.replace(/^(Sửa|Cập nhật)/,'Huỷ').replace(/:.*$/,'')+(x.after.cancelReason&&!e.summary.includes('lý do')?' · lý do: '+x.after.cancelReason:'')}
      out.push(e)}
  }
  return out.slice(0,200);
}
