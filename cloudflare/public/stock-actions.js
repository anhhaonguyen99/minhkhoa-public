import {palletLedger,checkPalletIssues,countedBalance} from './warehouse.js';
import {ADJUSTMENT,prepareWarehouse,approveWarehouse,docPrefix,nextDocNo} from './approval.js';
import {modal} from './compact-ui.js';
import {esc} from './workspace-redesign.js';
const NF_VN=new Intl.NumberFormat('vi-VN'),fmt=n=>NF_VN.format(n);

// Adjustment lines record the counted balance, not an overwrite of opening stock.
export function postStockAction(state,input,makeId){
 if(!['destroy','adjust'].includes(input.mode)||!/^\d{4}-\d{2}-\d{2}$/.test(input.date)||Number.isNaN(Date.parse(input.date))||!input.reason?.trim())throw Error('Nhập ngày và lý do hợp lệ.');
 const seen=new Set(),groups={receipt:[],issue:[]};
 for(const row of input.lines||[]){
   const p=state.products.find(p=>p.id===row.productId),key=JSON.stringify([row.productId,row.palletCode]);
   if(!p||p.trackStock===false||!row.palletCode||seen.has(key))throw Error('Chọn mã hàng và pallet; không chọn trùng một pallet.');
   seen.add(key);
   const ledger=palletLedger(state,p,input.date);
   if(!ledger.balances.has(row.palletCode))throw Error('Pallet chưa tồn tại vào ngày được chọn.');
   const before=input.mode==='adjust'?countedBalance(state,p,{date:input.date,soldAt:input.soldAt||'',id:''},row.palletCode):ledger.balances.get(row.palletCode),value=Number(row.value); // tồn sổ đúng giờ kiểm đếm
   if(String(row.value).trim()===''||!Number.isFinite(value)||value<0||(input.mode==='destroy'&&value===0))throw Error('Số lượng không hợp lệ.');
   const delta=input.mode==='adjust'?value-before:-value;
   if(Math.abs(delta)<0.000001)continue;
   const line={id:makeId('stock-line'),productId:p.id,palletCode:row.palletCode,qty:Math.abs(delta),unitCost:0};
   if(input.mode==='adjust')Object.assign(line,{countBaseline:before,countedQty:value});
   groups[delta>0?'receipt':'issue'].push(line);
 }
 if(!groups.receipt.length&&!groups.issue.length)throw Error('Chưa có chênh lệch tồn kho hoặc dòng xuất huỷ.');
 if(input.mode==='destroy'){const error=checkPalletIssues(state,groups.issue,input.date);if(error)throw Error(error)}
 const batchId=makeId('stock-batch'),docs=[];
 for(const type of ['receipt','issue']){
   if(!groups[type].length)continue;
   const reason=input.mode==='adjust'?ADJUSTMENT:'Xuất huỷ';
   const doc={id:makeId('stock-doc'),docNo:nextDocNo(state,docPrefix(type,reason)),date:input.date,...(input.soldAt?{soldAt:input.soldAt}:{}),type,reason,note:input.reason.trim(),stockAction:input.mode,batchId,lines:groups[type]};
   prepareWarehouse(doc);docs.push(doc);
 }
 state.inventoryDocs.push(...docs);return docs;
}

// Giờ Việt Nam: "HH:MM" của một thời điểm ISO; ghép ngày + giờ thành ISO.
const pad=n=>String(n).padStart(2,'0');
function vnTime(iso){const t=iso?Date.parse(iso):Date.now();const v=new Date((Number.isNaN(t)?Date.now():t)+7*3600e3);return pad(v.getUTCHours())+':'+pad(v.getUTCMinutes())}
function vnStamp(date,time){const ms=Date.parse(`${date}T${/^\d{2}:\d{2}$/.test(time||'')?time:'00:00'}:00+07:00`);return Number.isNaN(ms)?'':new Date(ms).toISOString()}
export function openStockAction(mode,c,existingId=''){
 if(c.readonly||c.cashier)return;
 const old=c.getState().inventoryDocs.find(d=>d.id===existingId);
 if(old?.status==='approved')return c.toast('Phiếu điều chỉnh đã duyệt không được sửa. Tạo phiếu điều chỉnh mới.');
 const m=modal(mode==='destroy'?'Xuất huỷ':'Kiểm kê tồn kho');
 m.body.innerHTML=`<form><div class="form-grid"><label>Ngày<input name="date" type="date" value="${esc(old?.date||c.now())}" required></label>${mode==='adjust'?`<label>Giờ kiểm kê<input name="time" type="time" value="${esc(vnTime(old?.soldAt))}" required></label>`:''}<label>Lý do<input name="reason" value="${esc(old?.note||'')}" required></label></div><p>${mode==='adjust'?'Chọn mã hàng: các pallet còn tồn hiện sẵn, mỗi pallet một dòng. Nhập <b>số tồn chính xác</b> đếm được; app tự tính tăng hay giảm. Để trống ô nào thì pallet đó không kiểm kê. Sau này nếu chứng từ trước giờ kiểm kê bị sửa, tồn tại giờ kiểm kê vẫn giữ đúng số đã nhập (app tự tính lại số điều chỉnh).':'Chọn từng pallet và số lượng cần huỷ. Không thay đổi công nợ hoặc tiền thu.'}</p><div data-stock-lines></div><button class="btn outline" type="button" data-add-stock>＋ Thêm pallet</button><p data-stock-error class="cloud-error" role="alert"></p>${mode==='adjust'?`<label class="stock-zero-toggle"><input type="checkbox" data-adjust-zero> Hiện cả pallet tồn 0</label><div class="modal-actions"><button class="btn outline" type="submit" data-intent="save">Lưu tạm</button>${c.role==='admin'?'<button class="btn primary" type="submit" data-intent="confirm">Xác nhận</button>':''}</div>`:'<button class="btn primary" type="submit">Xác nhận xuất huỷ</button>'}</form>`;
 const form=m.body.querySelector('form'),container=form.querySelector('[data-stock-lines]'),products=c.getState().products.filter(p=>p.trackStock!==false);
 const fillLots=(row,selected='')=>{
   const s=c.getState(),p=s.products.find(p=>p.id===row.querySelector('[data-stock-product]').value),select=row.querySelector('[data-stock-lot]');
   const lots=lotsOf(p);
   select.innerHTML='<option value="">Chọn pallet</option>'+lots.filter(([code,n])=>n>0||(mode==='adjust'&&(Math.abs(n)>0.000001||form.querySelector('[data-adjust-zero]')?.checked||code===selected))).map(([code,n])=>`<option value="${esc(code)}">${esc(code)} · tồn ${fmt(n)}</option>`).join('');
   select.value=selected;
 };
 const lotsOf=p=>p?[...palletLedger(c.getState(),p,form.elements.date.value,old?.id).balances]:[];
 // Điều chỉnh: chọn mã hàng xong thì mở sẵn một dòng cho mỗi pallet có tồn khác 0 (bỏ qua pallet đã có dòng).
 const expand=row=>{
   const pid=row.querySelector('[data-stock-product]').value,p=c.getState().products.find(p=>p.id===pid);
   const used=new Set([...container.children].filter(r=>r!==row&&r.querySelector('[data-stock-product]').value===pid).map(r=>r.querySelector('[data-stock-lot]').value));
   const codes=lotsOf(p).filter(([code,n])=>Math.abs(n)>0.000001&&!used.has(code)).map(([code])=>code);
   fillLots(row,codes[0]||'');let after=row;
   for(const code of codes.slice(1)){const r=add({productId:pid,palletCode:code});after.after(r);after=r}
 };
 const add=(line={})=>{
   const row=document.createElement('div');row.className='stock-action-row';
   row.innerHTML=`<label>Mã hàng<select data-stock-product><option value="">Chọn mã hàng</option>${products.map(p=>`<option value="${esc(p.id)}">${esc(p.code)} · ${esc(p.name)}</option>`).join('')}</select></label><label>Pallet<select data-stock-lot required></select></label><label>${mode==='adjust'?'Tồn chính xác':'Số lượng huỷ'}<input data-stock-value type="number" min="${mode==='adjust'?'0':'0.001'}" step="any" value="${line.countedQty??line.qty??''}"${mode==='adjust'?'':' required'}></label><button type="button" class="btn outline" data-stock-remove aria-label="Bỏ pallet">×</button>`;
   container.append(row);row.querySelector('[data-stock-product]').value=line.productId||'';
   row.querySelector('[data-stock-product]').onchange=()=>mode==='adjust'?expand(row):fillLots(row);
   // Ô gõ tìm mã hàng (giống màn Nhập hàng); ô chọn gốc ẩn đi, lúc lưu vẫn kiểm tra đã chọn mã.
   c.enhanceSelect?.(row.querySelector('[data-stock-product]'),'product');
   row.querySelector('[data-stock-remove]').onclick=()=>row.remove();fillLots(row,line.palletCode);return row;
 };
 (old?.lines||[{}]).forEach(l=>add(l));form.querySelector('[data-add-stock]').onclick=()=>add();
 form.elements.date.onchange=()=>container.querySelectorAll('.stock-action-row').forEach(row=>fillLots(row,row.querySelector('[data-stock-lot]').value));
 const zero=form.querySelector('[data-adjust-zero]');if(zero)zero.onchange=form.elements.date.onchange;
 let attempt=null,created=[];
 form.onsubmit=async e=>{
   e.preventDefault();const button=e.submitter||form.querySelector('[type=submit]'),confirmNow=button?.dataset.intent==='confirm';if(button.disabled)return;form.querySelectorAll('[type=submit]').forEach(b=>b.disabled=true);
   try{
     if(!attempt){
       const next=structuredClone(c.getState());
       if(old)next.inventoryDocs=next.inventoryDocs.filter(d=>d.id!==old.id);
       const docs=postStockAction(next,{mode,date:form.elements.date.value,soldAt:mode==='adjust'?vnStamp(form.elements.date.value,form.elements.time.value):'',reason:form.elements.reason.value,lines:[...container.children].filter(row=>!(mode==='adjust'&&row.querySelector('[data-stock-value]').value.trim()===''&&container.children.length>1)).map(row=>({productId:row.querySelector('[data-stock-product]').value,palletCode:row.querySelector('[data-stock-lot]').value,value:row.querySelector('[data-stock-value]').value}))},c.id);
       if(old){if(docs.length!==1||docs[0].type!==old.type)throw Error('Khi sửa phiếu, giữ cùng chiều tăng/giảm. Tạo phiếu mới nếu cần điều chỉnh chiều khác.');docs[0].id=old.id;docs[0].docNo=old.docNo}
       attempt=next;created=docs.map(d=>d.id);
     }
     await c.commit(attempt);
     // Xác nhận (admin): lưu phiếu chờ duyệt rồi duyệt ngay trong lần lưu thứ hai (máy chủ chỉ nhận duyệt phiếu đang chờ).
     if(confirmNow&&mode==='adjust'){const ids=attempt.inventoryDocs.filter(d=>d.batchId&&d.batchId===attempt.inventoryDocs.find(x=>x.id===created[0])?.batchId).map(d=>d.id);const next2=structuredClone(c.getState());for(const id of ids)approveWarehouse(next2,id,c.role);await c.commit(next2)}
     m.close();c.render();c.toast(mode==='adjust'?(confirmNow?'Đã xác nhận điều chỉnh tồn kho':'Đã lưu tạm phiếu điều chỉnh (chờ admin xác nhận)'):'Đã ghi nhận xuất huỷ');
   }catch(error){form.querySelector('[data-stock-error]').textContent=error.message}finally{form.querySelectorAll('[type=submit]').forEach(b=>b.disabled=false)}
 };
}
