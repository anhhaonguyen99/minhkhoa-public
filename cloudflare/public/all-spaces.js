// Số liệu của mọi kho cho các trang gộp (Sổ quỹ, Nhà cung cấp…). Tải một lần mỗi lần mở
// trang; kho đang mở luôn đọc trực tiếp từ dữ liệu đang sửa, nên thay đổi hiện ngay.
const store=new Map();

// Entry for one page: {spaces, loading, error}. Starts the load once; re-renders when done.
export function spacesFor(name,c){
  let e=store.get(name);
  if(!e){e={spaces:null,loading:false,error:''};store.set(name,e)}
  if(!e.spaces&&!e.loading&&!e.error&&c.loadAllSpaces){
    e.loading=true;
    c.loadAllSpaces().then(spaces=>{e.spaces=spaces;e.loading=false;c.render()}).catch(error=>{e.loading=false;e.error=error.message||String(error);c.render()});
  }
  return e;
}

// Spaces with the open warehouse replaced by the live state.
export function liveSpaces(e,c){return e.spaces?e.spaces.map(sp=>sp.id===c.scope?{...sp,data:c.getState()}:sp):null}

// After a debt document is written anywhere: every consolidated page reloads its numbers.
export function debtChanged(){store.clear();globalThis.dispatchEvent?.(new Event('mk-debt-changed'))}

// Forget a page's data (it is reloaded the next time the page is drawn).
export function resetSpaces(name){store.delete(name)}

// <select> of warehouses; `only` keeps some of them (e.g. where a customer exists).
export function spaceSelect(spaces,current,only=()=>true,name='space'){
  const list=spaces.filter(only);
  const pick=list.some(s=>s.id===current)?current:list[0]?.id;
  return `<select name="${name}" required>${list.map(s=>`<option value="${s.id}" ${s.id===pick?'selected':''}>${String(s.name).replace(/[<>&"]/g,'')}</option>`).join('')}</select>`;
}
