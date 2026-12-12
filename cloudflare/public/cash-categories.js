// Sửa tên loại thu / chi (chỉ admin), mở từ ô "Loại chi / Loại thu" của phiếu thu chi.
// Đổi tên thì mọi phiếu của loại đó trong kỳ chưa chốt sổ (cũ và mới, ở sổ chung và các kho) đổi theo;
// phiếu trong kỳ đã chốt sổ giữ nguyên.
import {modal} from './compact-ui.js';
import {esc} from './workspace-redesign.js';
import {CASH_KINDS,CASH_REASONS} from './cashbook.js';
import {COMMON} from './common-book.js';
import {debtChanged} from './all-spaces.js';

const fold=x=>String(x||'').trim().toLocaleLowerCase('vi');
const reasonOf=kind=>kind==='receipt'?'other_income':'other_expense';
// Phiếu thuộc loại: theo categoryId, hoặc phiếu cũ chỉ ghi tên loại.
const belongs=(v,cat,oldName)=>v.categoryId===cat.id||(!v.categoryId&&v.reason===reasonOf(cat.kind)&&fold(v.category)===fold(oldName));
const open=(s,v)=>!(s.periodClose?.through&&String(v.date)<=s.periodClose.through);

// Đổi tên phiếu của loại trong một sổ (s sửa tại chỗ). Trả về số phiếu đã đổi.
export function renameVouchers(s,cat,oldName,name){
  let n=0;for(const v of s.cashVouchers||[])if(belongs(v,cat,oldName)&&open(s,v)){v.category=name;v.categoryId=cat.id;n++}
  return n;
}
// Đổi tên loại ở sổ chung (s sửa tại chỗ), kèm các phiếu của sổ chung.
export function renameCashCategory(s,catId,name){
  const cat=(s.cashCategories||[]).find(x=>x.id===catId);if(!cat)throw Error('Không tìm thấy loại thu / chi.');
  const n=String(name||'').trim().replace(/\s+/g,' ');if(n.length<2)throw Error('Nhập tên loại (ít nhất 2 ký tự).');
  if([...CASH_KINDS[cat.kind].map(k=>CASH_REASONS[k]),...(s.cashCategories||[]).filter(x=>x.kind===cat.kind&&x.id!==cat.id).map(x=>x.name)].some(x=>fold(x)===fold(n)))throw Error(`Loại "${n}" đã có.`);
  const old=cat.name;cat.name=n;cat.renamedAt=new Date().toISOString();
  return {old,count:renameVouchers(s,cat,old,n)};
}

// c: {role, readonly, loadAllSpaces, updateSpace, toast}; done(cashCategories) sau khi lưu.
export async function openCategoryEditor(c,kind,done){
  if(c.readonly||c.role!=='admin')return c.toast?.('Chỉ admin được sửa danh sách loại thu / chi.');
  const word=kind==='receipt'?'thu':'chi',m=modal(`Sửa danh sách loại ${word}`);m.body.innerHTML='<p>Đang tải…</p>';
  let spaces;try{spaces=await c.loadAllSpaces()}catch(e){m.body.innerHTML=`<p class="cloud-error">Không tải được số liệu: ${esc(e.message)}</p>`;return}
  const draw=()=>{
    const common=spaces.find(s=>s.id===COMMON)?.data||{},cats=(common.cashCategories||[]).filter(x=>x.kind===kind);
    const count=cat=>spaces.reduce((n,sp)=>n+(sp.data?.cashVouchers||[]).filter(v=>belongs(v,cat,cat.name)&&open(sp.data,v)).length,0);
    m.body.innerHTML=`<p class="muted">Đổi tên một loại ${word}: mọi phiếu của loại đó trong kỳ chưa chốt sổ (phiếu cũ và mới, mọi kho) đổi theo tên mới. Phiếu đã chốt sổ giữ nguyên. Các loại có sẵn (${CASH_KINDS[kind].map(k=>CASH_REASONS[k]).join(', ')}) không đổi tên được.</p>
      <div class="commerce-table"><table class="data-table cat-edit"><thead><tr><th>Tên loại ${word}</th><th class="money">Số phiếu</th><th></th></tr></thead><tbody>${cats.map(cat=>`<tr data-cat="${esc(cat.id)}"><td><input value="${esc(cat.name)}" maxlength="60" data-cat-name></td><td class="money">${count(cat)}</td><td><button type="button" class="btn outline mini" data-cat-save>Lưu tên</button></td></tr>`).join('')||`<tr><td colspan="3">Chưa có loại ${word} nào do người dùng tạo.</td></tr>`}</tbody></table></div>
      <p class="cloud-error" data-error role="alert"></p><div class="modal-actions"><button type="button" class="btn outline" data-close>Đóng</button></div>`;
    m.body.querySelector('[data-close]').onclick=m.close;
    m.body.querySelectorAll('[data-cat-save]').forEach(b=>b.onclick=async()=>{
      const tr=b.closest('tr'),id=tr.dataset.cat,name=tr.querySelector('[data-cat-name]').value,cat=cats.find(x=>x.id===id);
      if(fold(name)===fold(cat.name))return;
      if(!confirm(`Đổi tên loại ${word} "${cat.name}" thành "${name.trim()}"?\nCác phiếu của loại này trong kỳ chưa chốt sổ sẽ đổi theo.`))return;
      b.disabled=true;
      try{
        const old=cat.name;let total=0;
        const {data,result}=await c.updateSpace(COMMON,next=>renameCashCategory(next,id,name));total+=result.count;
        const fresh=data.cashCategories.find(x=>x.id===id);
        for(const sp of spaces)if(sp.id!==COMMON&&(sp.data?.cashVouchers||[]).some(v=>belongs(v,cat,old)&&open(sp.data,v))){
          const r=await c.updateSpace(sp.id,next=>renameVouchers(next,fresh,old,fresh.name));total+=r.result;
        }
        spaces=await c.loadAllSpaces();debtChanged();draw();done?.(data.cashCategories);c.toast?.(`Đã đổi tên loại ${word} và ${total} phiếu`);
      }catch(e){m.body.querySelector('[data-error]').textContent=e.message;b.disabled=false}
    });
  };
  draw();
}
