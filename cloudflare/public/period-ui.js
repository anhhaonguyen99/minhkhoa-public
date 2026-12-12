// Screens for the period close: "Chốt sổ" (admin) and "Sổ đã chốt" (everyone, read-only).
import {modal,recordPopup} from './compact-ui.js';
import {esc} from './workspace-redesign.js';
import {forgetArchive} from './report-archive.js';
import {closePlan,applyClose,applyReopen,applyAbort,archiveRows,closedSalesHistory,lastDayOfPreviousMonth,dayAfter,dmy,closedThrough,KIND_LABEL} from './period-close.js';

const NF_VN=new Intl.NumberFormat('vi-VN'),fmt=n=>NF_VN.format(Math.round(Number(n||0)));
const uuid=()=>globalThis.crypto?.randomUUID?.()||'10000000-1000-4000-8000-100000000000'.replace(/[018]/g,c=>(c^(crypto.getRandomValues(new Uint8Array(1))[0]&15)>>c/4).toString(16));
const localToday=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`};
const download=(value,name)=>{const url=URL.createObjectURL(new Blob([JSON.stringify(value)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),3000)};
const message=e=>e?.message||String(e);
const COUNT_COLS=[['order','Hoá đơn'],['inventory','Phiếu kho'],['cash_voucher','Thu/chi'],['debt_adjustment','Đ.chỉnh nợ']];

export function openPeriodClose(c){
  if(c.role!=='admin')return c.toast('Chỉ admin được chốt sổ.');
  const m=modal('Khoá sổ');m.root.querySelector('.commerce-dialog').classList.add('period-dialog');
  const today=localToday();let spaces=[],periods={},plans=null,busy=false;
  const head=`<p class="period-intro">Thường làm <b>mỗi năm một lần</b>, sau khi đã đối chiếu xong năm cũ. Chứng từ <b>đến hết ngày khoá</b> chuyển sang <b>Sổ đã chốt</b> (chỉ xem, in lại được) và không sửa được nữa; app giữ lại <b>số dư chuyển kỳ</b>: tồn từng pallet, nợ từng khách, số dư từng quỹ. Số liệu sau ngày khoá không thay đổi. Trước khi khoá, app tự tải về file sao lưu.</p>`;
  const draw=()=>{
    const def=(Number(today.slice(0,4))-1)+'-12-31';
    m.body.innerHTML=`${head}
    <div class="period-form"><label>Khoá sổ đến hết ngày<input type="date" data-through max="${dayBefore(today)}" value="${m.body.querySelector('[data-through]')?.value||def}"></label>
    <button class="btn outline" data-check>Kiểm tra</button><button class="btn primary" data-close-go disabled>Khoá sổ</button></div>
    <table class="data-table period-table"><thead><tr><th></th><th>Kho</th><th>Đã chốt đến</th>${COUNT_COLS.map(([,l])=>`<th>${l}</th>`).join('')}<th>Số dư chuyển kỳ</th></tr></thead><tbody>
    ${spaces.map(s=>{const p=plans?.get(s.id);return `<tr data-space-row="${esc(s.id)}"><td><input type="checkbox" data-space="${esc(s.id)}" ${m.body.querySelector(`[data-space="${s.id}"]`)?.checked===false?'':'checked'}></td><td><b>${esc(s.name)}</b></td><td>${closedThrough(s.data)?dmy(closedThrough(s.data)):'<small>Chưa chốt</small>'}</td>
      ${COUNT_COLS.map(([k])=>`<td class="money">${p?fmt(p.counts[k]||0):''}</td>`).join('')}
      <td>${p?`<small>${fmt(p.totals.pallets)} pallet · Nợ ${fmt(p.totals.debt)} ₫ · Quỹ ${fmt(p.totals.cash)} ₫</small>`:''}</td></tr>
      ${p&&(p.errors.length||p.warnings.length)?`<tr class="period-notes"><td></td><td colspan="${COUNT_COLS.length+3}">${p.errors.map(e=>`<div class="period-error">✖ ${esc(e)}</div>`).join('')}${p.warnings.map(e=>`<div class="period-warn">⚠ ${esc(e)}</div>`).join('')}</td></tr>`:''}`}).join('')}
    </tbody></table>
    <div class="period-progress" data-progress></div>
    <h3>Các kỳ đã chốt</h3><div data-periods>${periodList()}</div>`;
    m.body.querySelector('[data-check]').onclick=check;
    m.body.querySelector('[data-close-go]').onclick=run;
    m.body.querySelector('[data-through]').onchange=()=>{plans=null;draw()};
    m.body.querySelectorAll('[data-space]').forEach(x=>x.onchange=()=>{plans=null;draw()});
    m.body.querySelectorAll('[data-abort]').forEach(b=>b.onclick=()=>abort(b.dataset.abort,b.dataset.period));
    m.body.querySelectorAll('[data-finish-draft]').forEach(b=>b.onclick=()=>finishDraft(b.dataset.finishDraft,b.dataset.period));
    m.body.querySelectorAll('[data-reopen]').forEach(b=>b.onclick=()=>reopen(b.dataset.reopen,b.dataset.period,b.dataset.finish==='1'));
    const ok=plans&&selected().length&&selected().every(id=>plans.get(id)&&!plans.get(id).errors.length);
    m.body.querySelector('[data-close-go]').disabled=!ok||busy;
  };
  const dayBefore=d=>{const x=new Date(d+'T12:00:00Z');x.setUTCDate(x.getUTCDate()-1);return x.toISOString().slice(0,10)};
  const selected=()=>[...m.body.querySelectorAll('[data-space]:checked')].map(x=>x.dataset.space);
  const progress=html=>{const el=m.body.querySelector('[data-progress]');if(el)el.innerHTML=html};
  const periodList=()=>{
    const drafts=spaces.flatMap(s=>(periods[s.id]||[]).filter(p=>p.status==='draft').map(p=>({s,p})));
    const draftHtml=drafts.length?`<div class="period-error" data-drafts><b>Có lần chốt sổ dở dang.</b> Lần lưu bị đứt giữa chừng nên sổ có thể đang thiếu chứng từ. Chứng từ vẫn còn nguyên trong kho lưu trữ. Bấm <b>Khôi phục</b> để trả mọi thứ về như trước khi chốt (chưa làm xong thì chưa chốt lại được).<table class="data-table"><tbody>${drafts.map(({s,p})=>{const saved=s.data.periodClose?.periodId===p.id;return `<tr><td>${esc(s.name)}</td><td>đến ${dmy(p.through)}</td><td>${saved?'Đã lưu số dư, chỉ chưa xác nhận':'Chưa hoàn tất'}</td><td>${saved?`<button class="btn outline small" data-finish-draft="${esc(s.id)}" data-period="${esc(p.id)}">Hoàn tất</button>`:`<button class="btn primary small" data-abort="${esc(s.id)}" data-period="${esc(p.id)}">Khôi phục</button>`}</td></tr>`}).join('')}</tbody></table></div>`:'';
    const rows=spaces.flatMap(s=>(periods[s.id]||[]).filter(p=>p.status!=='draft').map(p=>({s,p})));
    if(!rows.length)return draftHtml+'<p class="muted">Chưa có kỳ nào được chốt.</p>';
    return draftHtml+`<table class="data-table"><thead><tr><th>Kho</th><th>Đến ngày</th><th>Trạng thái</th><th>Chứng từ</th><th>Lúc chốt</th><th></th></tr></thead><tbody>${rows.map(({s,p})=>{
      const latest=(periods[s.id]||[]).find(x=>x.status==='closed')?.id===p.id,current=s.data.periodClose?.periodId===p.id;
      const total=Object.values(p.info?.counts||{}).reduce((n,x)=>n+Number(x),0);
      const action=p.status==='closed'&&latest?(current?`<button class="btn outline small" data-reopen="${esc(s.id)}" data-period="${esc(p.id)}">Mở khoá</button>`:`<button class="btn outline small" data-reopen="${esc(s.id)}" data-period="${esc(p.id)}" data-finish="1">Hoàn tất mở lại</button>`):'';
      return `<tr><td>${esc(s.name)}</td><td>${dmy(p.through)}</td><td>${p.status==='closed'?'Đã chốt':'Đã mở lại'}</td><td class="money">${fmt(total)}</td><td><small>${p.closed_at?new Date(p.closed_at).toLocaleString('vi-VN'):''}</small></td><td>${action}</td></tr>`}).join('')}</tbody></table>`;
  };
  const load=async()=>{
    m.body.innerHTML=head+'<p>Đang tải dữ liệu các kho…</p>';
    try{
      spaces=await Promise.all((c.spaceIds||[c.scope]).map(id=>c.readSpace(id)));
      for(const s of spaces){try{periods[s.id]=await c.archive.periods(s.id)}catch(e){periods[s.id]=[];s.error=message(e)}}
      draw();
    }catch(e){m.body.innerHTML=head+`<p class="period-error">Không tải được dữ liệu: ${esc(message(e))}</p>`}
  };
  const check=()=>{
    const through=m.body.querySelector('[data-through]').value;
    plans=new Map(spaces.filter(s=>selected().includes(s.id)).map(s=>[s.id,closePlan(s.data,through,today)]));
    // A warehouse with nothing to close is fine when others have documents.
    for(const p of plans.values())if(p.total===0&&p.errors.length===1&&[...plans.values()].some(x=>x.total)){p.errors=[];p.warnings.push('Không có chứng từ đến ngày này, kho này được bỏ qua.')}
    draw();
  };
  const run=async()=>{
    const through=m.body.querySelector('[data-through]').value,ids=selected();
    if(!confirm(`Khoá sổ ${ids.length} kho đến hết ngày ${dmy(through)}?\n\nChứng từ đến ngày này sẽ chỉ còn xem được ở "Sổ đã chốt", không sửa được nữa. App sẽ tải file sao lưu về máy trước.`))return;
    busy=true;draw();
    download(Object.fromEntries(spaces.filter(s=>ids.includes(s.id)).map(s=>[s.id,s.data])),`minh-khoa-truoc-chot-so-${through}.json`);
    const done=[];
    for(const id of ids){
      const s=spaces.find(x=>x.id===id),label=s.name;
      try{
        progress(`<p>${esc(label)}: đang chuẩn bị…</p>`);
        Object.assign(s,await c.readSpace(id));
        const plan=closePlan(s.data,through,today);
        if(!plan.total){done.push(`${esc(label)}: không có chứng từ, bỏ qua`);continue}
        if(plan.errors.length)throw Error(plan.errors.join(' '));
        if((periods[id]||[]).some(p=>p.status==='draft'))throw Error('Còn một lần chốt dở dang. Bấm "Khôi phục" ở mục Các kỳ đã chốt trước.');
        const periodId=uuid(),rows=archiveRows(plan),rowsKey=JSON.stringify(rows);
        // Chạy thử trên bản sao: lỗi đối chiếu số dư báo ngay, và lấy sẵn dữ liệu để khôi phục nếu lúc lưu bị đứt.
        const dry=applyClose(structuredClone(s.data),plan,{periodId,by:c.username||''});
        await c.archive.begin(id,periodId,through,{counts:plan.counts,totals:plan.totals,restore:dry.restore,rollback:dry.rollback});
        if(rows.length)await c.archive.put(id,periodId,rows,(n,t)=>progress(`<p>${esc(label)}: lưu trữ ${fmt(n)}/${fmt(t)} chứng từ…</p>`));
        const hist=closedSalesHistory(s.data,plan.archived.orders);
        if(hist.length&&c.history)await c.history.import(id,hist,periodId,'Chốt sổ đến '+dmy(through),(n,t)=>progress(`<p>${esc(label)}: lịch sử bán hàng ${fmt(n)}/${fmt(t)}…</p>`));
        progress(`<p>${esc(label)}: đang lưu số dư chuyển kỳ…</p>`);
        const {result:info,data}=await c.updateSpace(id,next=>{
          const fresh=closePlan(next,through,today);
          if(JSON.stringify(archiveRows(fresh))!==rowsKey)throw Error('Dữ liệu kho vừa thay đổi trong lúc chốt. Bấm Kiểm tra rồi chốt lại.');
          return applyClose(next,fresh,{periodId,by:c.username||''});
        });
        await c.archive.finalize(id,periodId,info);
        s.data=data;c.onSpaceData?.(id,data);
        done.push(`${label}: đã chốt ${fmt(rows.length)} chứng từ`);
      }catch(e){done.push(`<span class="period-error">${esc(label)}: chưa chốt — ${esc(message(e))}</span>`)}
    }
    busy=false;plans=null;forgetArchive();
    for(const s of spaces){try{periods[s.id]=await c.archive.periods(s.id)}catch{}}
    draw();progress(done.map(x=>`<p>${x}</p>`).join(''));c.toast('Đã xử lý chốt sổ');
  };
  const abort=async(spaceId,periodId)=>{
    const s=spaces.find(x=>x.id===spaceId);let p=(periods[spaceId]||[]).find(x=>x.id===periodId);if(!s||!p)return;
    if(!confirm(`Khôi phục lần chốt dở dang của ${s.name}?\n\nApp trả mọi chứng từ về sổ và đặt lại số dư như trước khi chốt. Sau đó có thể chốt lại.`))return;
    busy=true;draw();
    try{
      p=(await c.archive.periods(spaceId)).find(x=>x.id===periodId)||p;
      progress(`<p>${esc(s.name)}: đang tải chứng từ từ kho lưu trữ…</p>`);
      const rows=await c.archive.rows(spaceId,periodId,n=>progress(`<p>${esc(s.name)}: đã tải ${fmt(n)} chứng từ…</p>`));
      progress(`<p>${esc(s.name)}: đang trả chứng từ về sổ…</p>`);
      const {data}=await c.updateSpace(spaceId,next=>applyAbort(next,p,rows));
      s.data=data;c.onSpaceData?.(spaceId,data);
      await c.archive.abort(spaceId,periodId);
      progress(`<p>${esc(s.name)}: đã khôi phục ${fmt(rows.length)} chứng từ, sổ về như trước khi chốt.</p>`);
    }catch(e){progress(`<p class="period-error">${esc(s.name)}: chưa khôi phục được — ${esc(message(e))}. Bấm Khôi phục lại, an toàn khi làm nhiều lần.</p>`)}
    busy=false;forgetArchive();try{periods[spaceId]=await c.archive.periods(spaceId)}catch{}
    const msg=m.body.querySelector('[data-progress]')?.innerHTML;draw();progress(msg||'');
  };
  const finishDraft=async(spaceId,periodId)=>{
    busy=true;draw();
    try{await c.archive.finalize(spaceId,periodId,{});progress('<p>Đã hoàn tất kỳ chốt.</p>')}catch(e){progress(`<p class="period-error">Chưa hoàn tất được — ${esc(message(e))}</p>`)}
    busy=false;forgetArchive();try{periods[spaceId]=await c.archive.periods(spaceId)}catch{}
    const msg=m.body.querySelector('[data-progress]')?.innerHTML;draw();progress(msg||'');
  };
  const reopen=async(spaceId,periodId,finishOnly)=>{
    const s=spaces.find(x=>x.id===spaceId),p=(periods[spaceId]||[]).find(x=>x.id===periodId);if(!s||!p)return;
    let reason='';
    if(!finishOnly){reason=(prompt(`Mở khoá sổ đến ${dmy(p.through)} của ${s.name}?\n\nToàn bộ chứng từ của kỳ này sẽ quay về app và sửa được như trước khi khoá. Ghi lý do mở khoá:`)||'').trim();if(!reason)return c.toast('Cần ghi lý do để mở khoá sổ.')}
    busy=true;draw();
    try{
      if(!finishOnly){
        progress(`<p>${esc(s.name)}: đang tải chứng từ của kỳ…</p>`);
        const rows=await c.archive.rows(spaceId,periodId,n=>progress(`<p>${esc(s.name)}: đã tải ${fmt(n)} chứng từ…</p>`));
        const {data}=await c.updateSpace(spaceId,next=>applyReopen(next,p,rows));
        s.data=data;c.onSpaceData?.(spaceId,data);
      }
      await c.archive.reopen(spaceId,periodId,reason);
      progress(`<p>${esc(s.name)}: đã mở lại kỳ đến ${dmy(p.through)}.</p>`);
    }catch(e){progress(`<p class="period-error">${esc(s.name)}: chưa mở lại được — ${esc(message(e))}</p>`)}
    busy=false;forgetArchive();try{periods[spaceId]=await c.archive.periods(spaceId)}catch{}
    const msg=m.body.querySelector('[data-progress]')?.innerHTML;draw();progress(msg||'');
  };
  void load();
}

// Read-only browser of archived documents of the open warehouse.
export function openClosedBook(c){
  const m=modal('Sổ đã chốt · '+(c.name||''));m.root.querySelector('.commerce-dialog').classList.add('period-dialog','closed-book');
  const s=c.getState(),through=closedThrough(s),ui={kind:'order',from:'',to:through||'',customer:'',search:''};let periods=null;
  const customerName=id=>s.customers.find(x=>x.id===id)?.name||'';
  const kinds=[['order','Hoá đơn bán'],['inventory','Phiếu nhập/xuất'],['cash_voucher','Phiếu thu/chi'],['debt_adjustment','Điều chỉnh công nợ'],['ledger','Bút toán công nợ'],['all','Tất cả chứng từ']];
  const shell=()=>{m.body.innerHTML=`<p class="period-intro">${through?`Đã chốt sổ đến <b>${dmy(through)}</b>. Chứng từ ở đây chỉ xem và in lại, không sửa được.`:'Kho này chưa chốt sổ kỳ nào.'}</p>
    <div class="closed-filters"><select data-f="kind">${kinds.map(([v,l])=>`<option value="${v}" ${ui.kind===v?'selected':''}>${l}</option>`).join('')}</select>
    <label>Từ<input type="date" data-f="from" value="${ui.from}"></label><label>Đến<input type="date" data-f="to" value="${ui.to}"></label>
    <select data-f="customer"><option value="">Tất cả khách hàng</option>${s.customers.map(x=>`<option value="${esc(x.id)}" ${ui.customer===x.id?'selected':''}>${esc(x.name)}</option>`).join('')}</select>
    <input data-f="search" placeholder="Số chứng từ" value="${esc(ui.search)}"><button class="btn primary" data-go>Xem</button></div><div data-result></div>`;
    m.body.querySelectorAll('[data-f]').forEach(x=>x.onchange=()=>{ui[x.dataset.f]=x.value});
    c.enhanceSelect?.(m.body.querySelector('select[data-f="customer"]'),'customer');
    m.body.querySelector('[data-f="search"]').onkeydown=e=>{if(e.key==='Enter'){ui.search=e.target.value;void query()}};
    m.body.querySelector('[data-go]').onclick=()=>{ui.search=m.body.querySelector('[data-f="search"]').value;void query()};
  };
  const query=async()=>{
    const out=m.body.querySelector('[data-result]');out.innerHTML='<p>Đang tải…</p>';
    try{
      periods??=(await c.archive.periods(c.scope)).filter(p=>p.status==='closed').map(p=>p.id);
      if(!periods.length){out.innerHTML='<p class="muted">Chưa có chứng từ nào được chốt.</p>';return}
      const rows=await c.archive.query({periods,kinds:ui.kind==='all'?['order','inventory','cash_voucher','debt_adjustment']:[ui.kind],from:ui.from,to:ui.to,customerId:ui.customer,search:ui.search.trim(),limit:500});
      const sum=rows.reduce((n,r)=>n+Number(r.amount||0),0);
      out.innerHTML=rows.length?`<p class="muted">${fmt(rows.length)} chứng từ${rows.length>=500?' (hiện tối đa 500, lọc hẹp hơn để xem thêm)':''} · Tổng ${fmt(sum)} ₫</p>
      <div class="table-scroll"><table class="data-table"><thead><tr><th>Ngày</th><th>Số</th><th>Loại</th><th>Khách hàng / Nội dung</th><th class="money">Số tiền</th><th></th></tr></thead><tbody>${rows.map((r,i)=>`<tr><td>${dmy(r.doc_date)}</td><td><b>${esc(r.doc_no||'—')}</b></td><td>${esc(r.data.periodCarry?'Số dư chuyển kỳ':KIND_LABEL[r.kind]||r.kind)}</td><td>${esc(customerName(r.customer_id)||r.data.reason||r.data.description||r.data.party||r.data.supplier||'')}</td><td class="money">${fmt(r.amount)}</td><td class="row-actions">${r.kind!=='ledger'?`<button class="btn outline small" data-view="${i}">Xem</button>`:''}${r.kind==='order'&&c.print?`<button class="btn outline small" data-print="${i}">In</button>`:''}</td></tr>`).join('')}</tbody></table></div>`:'<p class="muted">Không có chứng từ phù hợp.</p>';
      out.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>{const r=rows[Number(b.dataset.view)],doc=r.data,fake={...s,orders:[],inventoryDocs:[],cashVouchers:[],debtAdjustments:[]};({order:fake.orders,inventory:fake.inventoryDocs,cash_voucher:fake.cashVouchers,debt_adjustment:fake.debtAdjustments}[r.kind]||[]).push(doc);recordPopup(fake,doc.id,{readonly:true})});
      out.querySelectorAll('[data-print]').forEach(b=>b.onclick=()=>{m.close();c.print(rows[Number(b.dataset.print)].data)});
    }catch(e){out.innerHTML=`<p class="period-error">Không tải được: ${esc(message(e))}</p>`}
  };
  shell();if(through)void query();
}
export {dayAfter};
