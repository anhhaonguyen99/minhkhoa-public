// Xuất Excel Sổ quỹ có định dạng: tiêu đề lớn, hàng tiêu đề cột in đậm nền xanh, số có dấu
// phân cách, cột Thu / Chi tách riêng, cuối bảng: Quỹ đầu kỳ · Tổng thu · Tổng chi · Tồn quỹ cuối kỳ.
// Dùng bản SheetJS có hỗ trợ định dạng ô (xlsx-js-style), tải khi bấm xuất; bản XLSX chung của app giữ nguyên.
const STYLE_URL='https://cdn.jsdelivr.net/npm/xlsx-js-style@1.2.0/dist/xlsx.min.js';
let loading=null;
export function loadStyledXlsx(){
  if(loading)return loading;
  loading=new Promise((resolve,reject)=>{
    const keep=window.XLSX,s=document.createElement('script');s.src=STYLE_URL;s.async=true;
    s.onload=()=>{const styled=window.XLSX;window.XLSX=keep;styled?.utils?resolve(styled):reject(Error('Không tải được bộ xuất Excel có định dạng.'))};
    s.onerror=()=>{window.XLSX=keep;loading=null;reject(Error('Không tải được bộ xuất Excel có định dạng. Kiểm tra mạng rồi thử lại.'))};
    document.head.append(s);
  });
  return loading;
}

const dmy=s=>/^\d{4}-\d{2}-\d{2}$/.test(String(s||''))?`${s.slice(8,10)}/${s.slice(5,7)}/${s.slice(0,4)}`:String(s||'');
const BORDER={top:{style:'thin',color:{rgb:'B7C3D0'}},bottom:{style:'thin',color:{rgb:'B7C3D0'}},left:{style:'thin',color:{rgb:'B7C3D0'}},right:{style:'thin',color:{rgb:'B7C3D0'}}};
const FONT='Arial';
export const ST={
  title:{font:{name:FONT,bold:true,sz:16,color:{rgb:'0B4F9C'}},alignment:{horizontal:'center',vertical:'center'}},
  sub:{font:{name:FONT,italic:true,sz:10,color:{rgb:'475569'}},alignment:{horizontal:'center'}},
  head:{font:{name:FONT,bold:true,sz:11,color:{rgb:'FFFFFF'}},fill:{fgColor:{rgb:'1565C0'}},alignment:{horizontal:'center',vertical:'center',wrapText:true},border:BORDER},
  cell:{font:{name:FONT,sz:10},alignment:{vertical:'top',wrapText:true},border:BORDER},
  money:{font:{name:FONT,sz:10},numFmt:'#,##0;-#,##0;""',alignment:{vertical:'top'},border:BORDER},
  off:{font:{name:FONT,sz:10,color:{rgb:'94A3B8'},strike:true},alignment:{vertical:'top',wrapText:true},border:BORDER},
  offMoney:{font:{name:FONT,sz:10,color:{rgb:'94A3B8'},strike:true},numFmt:'#,##0;-#,##0;""',alignment:{vertical:'top'},border:BORDER},
  sumLabel:{font:{name:FONT,bold:true,sz:11},fill:{fgColor:{rgb:'E8F1FB'}},alignment:{horizontal:'right'},border:BORDER},
  sumMoney:{font:{name:FONT,bold:true,sz:11},fill:{fgColor:{rgb:'E8F1FB'}},numFmt:'#,##0;-#,##0;0',border:BORDER},
  endLabel:{font:{name:FONT,bold:true,sz:12,color:{rgb:'FFFFFF'}},fill:{fgColor:{rgb:'0B4F9C'}},alignment:{horizontal:'right'},border:BORDER},
  endMoney:{font:{name:FONT,bold:true,sz:12,color:{rgb:'FFFFFF'}},fill:{fgColor:{rgb:'0B4F9C'}},numFmt:'#,##0;-#,##0;0',border:BORDER},
  blank:{fill:{fgColor:{rgb:'E8F1FB'}},border:BORDER},
};
const cell=(v,s)=>({v:v??'',t:typeof v==='number'?'n':'s',s});

// Một bảng có tiêu đề + dòng phụ + hàng tiêu đề cột + dữ liệu + các dòng tổng (nhãn gộp các cột trước cột tiền).
function sheet(X,{title,sub,head,widths,rows,totals,moneyCols}){
  const n=head.length,aoa=[[cell(title,ST.title),...Array(n-1).fill(cell('',ST.title))],[cell(sub,ST.sub),...Array(n-1).fill(cell('',ST.sub))],[],head.map(h=>cell(h,ST.head))];
  for(const r of rows)aoa.push(r.values.map((v,i)=>cell(v,moneyCols.includes(i)?(r.off?ST.offMoney:ST.money):(r.off?ST.off:ST.cell))));
  const merges=[{s:{r:0,c:0},e:{r:0,c:n-1}},{s:{r:1,c:0},e:{r:1,c:n-1}}];
  if(totals?.length){aoa.push([]);
    for(const t of totals){const r=aoa.length,first=t.col??moneyCols[0],end=t.last;
      const row=[];for(let i=0;i<n;i++)row.push(i<first-1?cell('',end?ST.endLabel:ST.blank):i===first-1?cell(t.label,end?ST.endLabel:ST.sumLabel):i===first||(t.cols||[]).includes(i)?cell(t.values?t.values[i]:t.value,end?ST.endMoney:ST.sumMoney):cell('',end?ST.endLabel:ST.blank));
      if(first>1)merges.push({s:{r,c:0},e:{r,c:first-1}}),row[0]=cell(t.label,end?ST.endLabel:ST.sumLabel);
      aoa.push(row)}}
  const ws=X.utils.aoa_to_sheet(aoa);ws['!merges']=merges;ws['!cols']=widths.map(wch=>({wch}));
  ws['!rows']=[{hpt:26},{hpt:16},{hpt:6},{hpt:30}];ws['!autofilter']={ref:X.utils.encode_range({s:{r:3,c:0},e:{r:3+rows.length,c:n-1}})};
  return ws;
}

// d: {from, to, fundLabel, filterLabel, groups:[{label,rows,opening,receipts,payments,closing}], selected:[group], vouchers:[…]}
export async function exportCashbook(d){
  const X=await loadStyledXlsx(),book=X.utils.book_new();
  const period=`Từ ${dmy(d.from)} đến ${dmy(d.to)}`;
  const vs=d.vouchers.map(v=>{const t=Date.parse(v.soldAt||''),hm=Number.isNaN(t)?'':new Date(t+7*3600e3).toISOString().slice(11,16),amt=Number(v.amount||0),off=v.status==='cancelled';
    return {off,in:v.kind==='receipt'&&!off?amt:0,out:v.kind==='payment'&&!off?amt:0,values:[dmy(v.date)+(hm?' '+hm:''),v.space,v.no,v.kind==='receipt'?'Phiếu thu':'Phiếu chi',v.typeLabel,v.customer||v.party||'',v.note||'',v.accountName+(v.counterName?' ↔ '+v.counterName:''),v.kind==='receipt'?amt:'',v.kind==='payment'?amt:'',off?'Đã huỷ':'']}});
  const tin=vs.reduce((n,r)=>n+r.in,0),tout=vs.reduce((n,r)=>n+r.out,0),opening=d.selected.reduce((n,g)=>n+g.opening,0),closing=d.selected.reduce((n,g)=>n+g.closing,0),receipts=d.selected.reduce((n,g)=>n+g.receipts,0),payments=d.selected.reduce((n,g)=>n+g.payments,0);
  const filtered=!!d.filterLabel;
  X.utils.book_append_sheet(book,sheet(X,{title:'SỔ QUỸ'+(d.fundLabel?' · '+d.fundLabel.toUpperCase():''),sub:`${period}${filtered?' · '+d.filterLabel:''} · ${vs.length} phiếu`,
    head:['Thời gian','Kho','Số phiếu','Phiếu','Loại thu / chi','Người nộp / nhận','Ghi chú','Quỹ / tài khoản','Thu (₫)','Chi (₫)','Trạng thái'],widths:[17,11,13,10,22,24,30,22,16,16,10],
    rows:vs,moneyCols:[8,9],totals:[
      // Tổng thu / chi của quỹ lấy theo sổ (khớp Tồn đầu + Thu − Chi = Tồn cuối, chuyển tiền giữa các quỹ tự triệt tiêu).
      ...(filtered?[{label:'Thu các phiếu đang lọc',col:8,value:tin},{label:'Chi các phiếu đang lọc',col:9,value:tout}]:[]),
      {label:'Quỹ đầu kỳ',col:8,value:opening},
      {label:'Tổng thu',col:8,value:receipts},
      {label:'Tổng chi',col:9,value:payments},
      {label:'Tồn quỹ cuối kỳ',col:8,value:closing,last:true}]}),'So quy');
  const gs=d.groups,sum=k=>gs.reduce((n,g)=>n+g[k],0);
  X.utils.book_append_sheet(book,sheet(X,{title:'TỔNG HỢP QUỸ / TÀI KHOẢN',sub:period,head:['Quỹ / tài khoản','Kho','Tồn đầu kỳ (₫)','Thu (₫)','Chi (₫)','Tồn cuối kỳ (₫)'],widths:[40,14,18,18,18,18],
    rows:gs.map(g=>({values:[g.label,g.rows.length>1?`${g.rows.length} kho`:g.rows[0]?.space||'',g.opening,g.receipts,g.payments,g.closing]})),moneyCols:[2,3,4,5],
    totals:[{label:'Tổng cộng',col:2,cols:[2,3,4,5],values:[0,0,sum('opening'),sum('receipts'),sum('payments'),sum('closing')],last:true}]}),'Tong hop');
  X.writeFile(book,`So-quy-${d.from}-${d.to}.xlsx`);
}
