// "Tài khoản": one list for both servers (kho giấy · kho nẹp/khác/sổ quỹ). Admin creates
// accounts (admin or kế toán), names the employee, resets passwords, locks, and can give a
// kế toán full admin rights for a while (trial period).
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const ROLE_LABEL={admin:'Admin',ketoan:'Kế toán',report:'Sếp (chỉ xem)',accountant:'Kế toán 1 kho (cũ)',cashier:'Thủ quỹ (cũ)'};
const today=()=>new Date(Date.now()+7*3600e3).toISOString().slice(0,10);
const dmy=d=>d?d.slice(8,10)+'/'+d.slice(5,7)+'/'+d.slice(0,4):'';
const minPass=role=>role==='report'?6:12;
const fullNow=u=>u.role==='ketoan'&&u.full_access&&(!u.full_until||u.full_until>=today());

// Merge the member lists of every server by username.
export function mergeAccounts(groups){
  const map=new Map();
  for(const {p,users} of groups)for(const u of users){
    const a=map.get(u.username)||{username:u.username,display_name:'',role:u.role,active:true,full_access:false,full_until:null,scopes:[],where:[]};
    a.where.push({p,u});a.scopes.push(u.scope);if(u.display_name)a.display_name=u.display_name;
    if(u.role==='admin'||a.role!=='admin'&&u.role==='ketoan')a.role=u.role;
    a.active=a.active&&u.active;if(u.full_access){a.full_access=true;a.full_until=u.full_until}
    map.set(u.username,a);
  }
  return [...map.values()].sort((a,b)=>(a.role==='admin'?0:1)-(b.role==='admin'?0:1)||a.username.localeCompare(b.username));
}

export async function manageAccounts(projects,me){
  const overlay=document.createElement('div');overlay.className='cloud-login';
  overlay.innerHTML='<div class="cloud-users accounts"><div class="modal-head"><h2>Quản lý tài khoản</h2><button class="icon-btn" id="users-close">×</button></div><div id="users-body">Đang tải…</div></div>';
  document.body.append(overlay);overlay.querySelector('#users-close').onclick=()=>overlay.remove();
  const body=overlay.querySelector('#users-body');
  const call=async(p,req)=>{const {data,error}=await p.client.functions.invoke('minh-khoa-accounts',{body:req});if(error||data?.error){let msg=data?.error;if(!msg&&error?.context?.json)try{msg=(await error.context.json()).error}catch{}throw Error(msg||error.message)}return data};
  const say=(t,bad=true)=>{const e=body.querySelector('#user-error');if(e){e.textContent=t;e.classList.toggle('ok',!bad)}};
  let accounts=[];
  const draw=async()=>{
    try{accounts=mergeAccounts(await Promise.all(projects.map(async p=>({p,...await call(p,{action:'list'})}))))}catch(e){body.textContent=e.message;return}
    body.innerHTML=`<p class="muted">Admin: toàn quyền. Kế toán: làm việc ở mọi kho như admin nhưng <b>không duyệt</b> được phiếu cần admin duyệt (cân đối tồn kho), không chốt/mở khoá sổ, không xoá hoá đơn, không quản lý tài khoản. Có thể bật <b>toàn quyền</b> cho kế toán trong thời gian chạy thử. Sếp (chỉ xem): xem Tổng quan, Báo cáo, Hạch toán KD, Khách hàng, Hàng hoá; không sửa được gì.</p>
    <table class="data-table"><thead><tr><th>Tên đăng nhập</th><th>Tên nhân viên</th><th>Quyền</th><th>Phạm vi</th><th>Trạng thái</th><th></th></tr></thead><tbody>${accounts.map((a,i)=>`<tr${a.active?'':' class="muted-row"'}>
      <td><b>${esc(a.username)}</b></td><td>${esc(a.display_name)||'<span class="muted">—</span>'}</td>
      <td>${esc(ROLE_LABEL[a.role]||a.role)}${fullNow(a)?` <span class="chip">toàn quyền${a.full_until?' đến '+dmy(a.full_until):''}</span>`:a.full_access?' <span class="chip">toàn quyền đã hết hạn</span>':''}</td>
      <td>${a.scopes.includes('*')?(a.where.length<projects.length?'<span class="cloud-error">Thiếu ở '+esc(projects.filter(p=>!a.where.some(w=>w.p===p)).map(p=>p.name).join(', '))+' – đặt mật khẩu để tạo</span>':'Mọi kho'):esc(a.scopes.join(', '))}</td>
      <td>${a.active?'Hoạt động':'Đã khoá'}</td>
      <td class="account-actions"><button class="btn mini outline" data-edit="${i}">Sửa</button><button class="btn mini outline" data-pass="${i}">Đặt mật khẩu</button>${a.username===me?'':`<button class="btn mini outline ${a.active?'danger-btn':''}" data-lock="${i}">${a.active?'Khoá':'Mở khoá'}</button>`}</td></tr>`).join('')}</tbody></table>
    <h3>Thêm tài khoản</h3><form id="new-account" class="form-grid"><label>Tên đăng nhập<input name="username" pattern="[a-z][a-z0-9_]{2,39}" title="chữ thường không dấu, số, _" required></label><label>Tên nhân viên<input name="display_name" maxlength="80" required></label><label>Mật khẩu (≥ 12 ký tự; Sếp ≥ 6)<input name="password" type="password" minlength="6" required></label><label>Quyền<select name="role"><option value="ketoan">Kế toán</option><option value="admin">Admin</option><option value="report">Sếp (chỉ xem)</option></select></label><button class="btn primary">Tạo tài khoản</button></form>
    <p id="user-error" class="cloud-error" role="alert"></p>`;
    body.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>edit(accounts[b.dataset.edit]));
    body.querySelectorAll('[data-pass]').forEach(b=>b.onclick=()=>password(accounts[b.dataset.pass]));
    body.querySelectorAll('[data-lock]').forEach(b=>b.onclick=async()=>{const a=accounts[b.dataset.lock];if(a.active&&!confirm(`Khoá tài khoản ${a.username}? Người này sẽ không đăng nhập được.`))return;try{for(const w of a.where)await call(w.p,{action:'update',user_id:w.u.user_id,active:!a.active});await draw()}catch(e){say(e.message)}});
    body.querySelector('#new-account').onsubmit=async e=>{e.preventDefault();const v=Object.fromEntries(new FormData(e.currentTarget));v.username=v.username.trim().toLowerCase();
      if(v.password.length<minPass(v.role))return say(`Mật khẩu tối thiểu ${minPass(v.role)} ký tự.`);if(accounts.some(a=>a.username===v.username))return say('Tên đăng nhập đã có. Dùng "Đặt mật khẩu" nếu tài khoản còn thiếu ở một máy chủ.');
      const done=[];try{for(const p of projects){await call(p,{action:'create',username:v.username,password:v.password,role:v.role,scope:'*',display_name:v.display_name});done.push(p.name)}await draw();say(`Đã tạo ${v.username} (${ROLE_LABEL[v.role]}) cho mọi kho.`,false)}
      catch(err){say('Lỗi: '+err.message+(done.length?' (đã tạo ở '+done.join(', ')+')':''))}};
  };
  const edit=a=>{
    const m=document.createElement('div');m.className='account-edit';
    m.innerHTML=`<h3>Sửa ${esc(a.username)}</h3><form class="form-grid"><label>Tên nhân viên<input name="display_name" maxlength="80" value="${esc(a.display_name)}"></label>
      <label>Quyền<select name="role">${['ketoan','admin','report',...(['accountant','cashier'].includes(a.role)?[a.role]:[])].map(r=>`<option value="${r}" ${a.role===r?'selected':''}>${ROLE_LABEL[r]}</option>`).join('')}</select></label>
      <label class="full-row"><input type="checkbox" name="full_access" ${a.full_access?'checked':''}> Toàn quyền như admin (chỉ cho kế toán)</label>
      <label>Toàn quyền đến hết ngày<input type="date" name="full_until" value="${esc(a.full_until||'')}"><small>Bỏ trống = đến khi admin tắt</small></label>
      <div class="modal-actions"><button type="button" class="btn outline" data-cancel>Huỷ</button><button class="btn primary">Lưu</button></div></form>`;
    body.prepend(m);m.scrollIntoView({block:'nearest'});m.querySelector('[data-cancel]').onclick=()=>m.remove();
    m.querySelector('form').onsubmit=async e=>{e.preventDefault();const v=Object.fromEntries(new FormData(e.currentTarget)),full=!!v.full_access;
      if(a.username===me&&a.role==='admin'&&v.role!=='admin')return say('Không thể tự bỏ quyền admin của mình.');
      if(['ketoan','admin','report'].includes(v.role)&&a.where.length<projects.length&&!confirm('Tài khoản chưa có ở mọi máy chủ. Lưu xong hãy bấm "Đặt mật khẩu" để tạo phần còn thiếu. Tiếp tục?'))return;
      try{for(const w of a.where){const req={action:'update',user_id:w.u.user_id,display_name:v.display_name};if(v.role!==w.u.role)req.role=v.role;if(v.role==='ketoan'){req.full_access=full;req.full_until=full&&v.full_until?v.full_until:null}await call(w.p,req)}await draw();say('Đã lưu '+a.username,false)}
      catch(err){say(err.message)}};
  };
  const password=async a=>{
    const need=minPass(a.role),pw=prompt(`Mật khẩu mới cho ${a.username} (tối thiểu ${need} ký tự):`);if(!pw)return;if(pw.length<need)return say(`Mật khẩu tối thiểu ${need} ký tự.`);
    try{for(const p of projects){const w=a.where.find(w=>w.p===p);if(w)await call(p,{action:'update',user_id:w.u.user_id,password:pw});else if(['admin','ketoan','report'].includes(a.role))await call(p,{action:'create',username:a.username,password:pw,role:a.role,scope:'*',display_name:a.display_name})}await draw();say('Đã đặt mật khẩu mới cho '+a.username,false)}
    catch(e){say(e.message)}
  };
  await draw();
}
