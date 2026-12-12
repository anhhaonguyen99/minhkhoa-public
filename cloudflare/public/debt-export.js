const dateLabel=d=>d.split('-').reverse().join('/');
export function debtReport(s,customerId,from,to){
 if(!from||!to||from>to)throw Error('Khoảng ngày không hợp lệ.');
 const customer=s.customers.find(c=>c.id===customerId);if(!customer)throw Error('Không tìm thấy khách hàng.');
 const ledger=s.ledger.filter(l=>l.customerId===customerId).slice().sort((a,b)=>a.date.localeCompare(b.date)||String(a.orderNo).localeCompare(String(b.orderNo)));
 const opening=Number(customer.openingDebt||0)+ledger.filter(l=>l.date<from).reduce((n,l)=>n+Number(l.amount),0),rows=[];let balance=opening;
 const add=(date,description,unit,qty,price,amount)=>{balance+=amount;rows.push({date,description,unit,qty,price,debit:Math.max(amount,0),credit:Math.max(-amount,0),debitBalance:Math.max(balance,0),creditBalance:Math.max(-balance,0)})};
 for(const l of ledger.filter(l=>l.date>=from&&l.date<=to)){
  const order=s.orders.find(o=>o.id===l.orderId&&o.customerId===customerId),amount=Number(l.amount);
  if(order&&l.type!=='customer_payment'&&amount===Number(order.total??order.lines.reduce((n,x)=>n+x.qty*x.unitPrice,0)-Number(order.discount||0))){
   const gross=order.lines.reduce((n,x)=>n+Number(x.qty)*Number(x.unitPrice),0),discount=Number(order.discount||0);
   if(Math.abs(gross-discount-amount)<.001){for(const x of order.lines){const p=s.products.find(p=>p.id===x.productId);add(l.date,`${p?.name||p?.code||'Hàng bán'} · ${order.orderNo}`,p?.unit||'',Number(x.qty),Number(x.unitPrice),Number(x.qty)*Number(x.unitPrice))}if(discount)add(l.date,'Giảm giá hóa đơn '+order.orderNo,'',null,null,-discount);continue}
  }
  const returned=(s.inventoryDocs||[]).find(d=>d.id===l.orderId&&d.returnOrderId);
  if(returned&&returned.lines.every(x=>Number.isFinite(Number(x.creditAmount)))&&Math.abs(returned.lines.reduce((n,x)=>n+Number(x.creditAmount),0)+amount)<.001){for(const x of returned.lines){const p=s.products.find(p=>p.id===x.productId);add(l.date,`Trả hàng (sau giảm giá): ${p?.name||'Hàng'} · ${returned.docNo}`,p?.unit||'',-Number(x.qty),Number(x.creditAmount)/Number(x.qty),-Number(x.creditAmount))}continue}
  add(l.date,`${l.description||'Phát sinh công nợ'}${l.orderNo?' · '+l.orderNo:''}`,'',null,null,amount);
 }
 const closing=opening+ledger.filter(l=>l.date>=from&&l.date<=to).reduce((n,l)=>n+Number(l.amount),0);
 if(Math.abs(balance-closing)>.001)throw Error('Chi tiết chưa khớp công nợ. Không xuất file.');
 return {customer,from,to,opening,closing,rows};
}
export function debtWorkbook(XLSX,report){
 const {customer,from,to,opening,rows}=report;
 const aoa=[['CHI TIẾT CÔNG NỢ PHẢI THU'],[`Tài khoản: 131; Khách hàng: ${customer.name}; Từ ngày ${dateLabel(from)} đến ngày ${dateLabel(to)}`],['Ngày hạch toán','Diễn giải','ĐVT','Số lượng','Đơn giá','Phát sinh',null,'Số dư'],[null,null,null,null,null,'Nợ','Có','Nợ','Có'],[`Tên khách hàng: ${customer.name} (${customer.code})`,null,null,rows.reduce((n,r)=>n+(r.qty||0),0),null,rows.reduce((n,r)=>n+r.debit,0),rows.reduce((n,r)=>n+r.credit,0)], [null,'Số dư đầu kỳ',null,null,null,0,0,Math.max(opening,0),Math.max(-opening,0)],...rows.map(r=>[new Date(r.date+'T00:00:00'),r.description,r.unit,r.qty,r.price,r.debit,r.credit,r.debitBalance,r.creditBalance])];
 aoa.push([null,'Cộng phát sinh / Số dư cuối kỳ',null,rows.reduce((n,r)=>n+(r.qty||0),0),null,rows.reduce((n,r)=>n+r.debit,0),rows.reduce((n,r)=>n+r.credit,0),Math.max(report.closing,0),Math.max(-report.closing,0)]);
 const ws=XLSX.utils.aoa_to_sheet(aoa,{cellDates:true,dateNF:'dd/mm/yyyy'});
 ws['!merges']=[{s:{r:0,c:0},e:{r:0,c:8}},{s:{r:1,c:0},e:{r:1,c:8}},{s:{r:4,c:0},e:{r:4,c:2}},...[0,1,2,3,4].map(c=>({s:{r:2,c},e:{r:3,c}})),{s:{r:2,c:5},e:{r:2,c:6}},{s:{r:2,c:7},e:{r:2,c:8}}];
 ws['!cols']=[14,60,10,16,18,20,20,22,22].map(wch=>({wch}));
 for(let r=4;r<aoa.length;r++)for(let c=3;c<=8;c++){const cell=ws[XLSX.utils.encode_cell({r,c})];if(cell?.t==='n')cell.z=c===3||c===4?'#,##0.###':'#,##0'}
 const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,ws,'Cong no phai thu');return book;
}
export function exportDebt(s,customerId,from,to){
 if(!window.XLSX)throw Error('Chưa tải được bộ xuất Excel. Kiểm tra mạng và tải lại trang.');
 const report=debtReport(s,customerId,from,to),book=debtWorkbook(window.XLSX,report);
 window.XLSX.writeFile(book,`Cong-no-${String(report.customer.code).replace(/[^a-zA-Z0-9_-]/g,'_')}-${from}-${to}.xlsx`);
}
