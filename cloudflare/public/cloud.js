import {createClient} from './vendor/supabase.js';
import {projects} from './cloud-config.js';
import {manageAccounts} from './accounts-ui.js';
import {changedCustomers,upsertShared} from './customer-sync.js';
import {commitCustomerImport} from './customer-register.js';
import {LOGOUT_MARKER,logoutEveryProject} from './auth-session.js';
import {SnapshotSync} from './snapshot-sync.js';
import {RowSync} from './row-sync.js';
import {recomputeAnchors} from './debt-anchor.js';
import {isTransient,timedFetch,syncMessage} from './sync-network.js';
import {tabIdentity,findRecovery} from './sync-recovery.js';
import {openRecoveryStore} from './recovery-store.js';
import {openSpaceStore,dropOtherCaches,rebaseOps} from './space-store.js';
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clients=projects.map(p=>({...p,client:createClient(p.url,p.key,{global:{fetch:timedFetch},auth:{storageKey:`mk-auth-${p.id}`,persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}})}));
function download(data,name){const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),3000)}
// Admin rights: admin, or a ketoan the admin gave full rights (until full_until, Vietnam date).
export const adminRights=m=>m.role==='admin'||(m.role==='ketoan'&&!!m.full_access&&(!m.full_until||m.full_until>=new Date(Date.now()+7*3600e3).toISOString().slice(0,10)));
async function memberships(){
 const results=await Promise.allSettled(clients.map(async p=>{
  const {data:{user},error:authError}=await p.client.auth.getUser();
  if(!user){if(authError&&isTransient(authError))throw authError;return null}
  const {data:member,error:memberError}=await p.client.from('mk_members').select('*').eq('user_id',user.id).eq('active',true).maybeSingle();
  if(memberError)throw memberError;if(!member)return null;
  member.baseRole=member.role;if(adminRights(member))member.role='admin';
  const {data:spaces,error}=await p.client.from('mk_spaces').select('id,name,revision,storage');if(error)throw error;
  return {...p,member,spaces};
 }));
 const valid=results.filter(r=>r.status==='fulfilled'&&r.value).map(r=>r.value);
 if(!valid.length&&results.some(r=>r.status==='rejected'))throw Error('Mất kết nối đến hệ thống. Vui lòng kiểm tra mạng và thử lại.');return valid;
}
export async function startCloud(){
 document.body.classList.add('cloud-loading');
 const overlay=document.querySelector('.cloud-login')||document.createElement('div');overlay.className='cloud-login';if(!overlay.isConnected)document.body.append(overlay);
 let connectionError='';
 // Đổi máy chủ Supabase (địa chỉ dự án khác lần đăng nhập trước): phiên cũ không dùng được ở máy chủ mới,
 // nên bắt đăng nhập lại một lần cho mọi dự án (nếu không, app chỉ vào được dự án còn phiên, VD chỉ Kho giấy).
 const AUTH_EPOCH=projects.map(p=>p.url).join('|'),epochKey='mk-auth-epoch',epochOk=(()=>{try{return localStorage.getItem(epochKey)===AUTH_EPOCH}catch{return true}})();
 if(!epochOk)await logoutEveryProject(clients,localStorage).catch(()=>{});
 let available=sessionStorage.getItem(LOGOUT_MARKER)||!epochOk?[]:await memberships().catch(error=>{connectionError=error.message;return []});
 if(!available.length)available=await new Promise(resolve=>{
  overlay.innerHTML='<form class="cloud-login-card"><span class="cloud-logo">MK</span><h1>Đăng nhập Minh Khoa</h1><label>Tên đăng nhập<input name="username" autocomplete="username" required autofocus></label><label>Mật khẩu<input name="password" type="password" autocomplete="current-password" required></label><p class="cloud-error" role="alert"></p><button class="btn primary">Đăng nhập</button></form>';
  if(connectionError){overlay.querySelector('.cloud-error').textContent=connectionError;const retry=document.createElement('button');retry.type='button';retry.className='btn outline';retry.textContent='Thử kết nối lại';retry.onclick=()=>location.reload();overlay.querySelector('form').append(retry)}
  overlay.querySelector('form').onsubmit=async event=>{event.preventDefault();const f=event.currentTarget,data=new FormData(f),username=String(data.get('username')).trim().toLowerCase(),button=f.querySelector('button');button.disabled=true;f.querySelector('.cloud-error').textContent='Đang đăng nhập…';try{if(!/^[a-z][a-z0-9_]{2,39}$/.test(username))throw Error('Tên đăng nhập không hợp lệ.');await logoutEveryProject(clients,localStorage);await Promise.all(clients.map(p=>p.client.auth.signInWithPassword({email:`${username}@minhkhoa.invalid`,password:String(data.get('password'))})));const result=await memberships();if(!result.length)throw Error('Sai tên/mật khẩu hoặc tài khoản đã bị khóa.');sessionStorage.removeItem(LOGOUT_MARKER);try{localStorage.setItem(epochKey,AUTH_EPOCH)}catch{}resolve(result)}catch(error){f.querySelector('.cloud-error').textContent=error.message;button.disabled=false}};
 });
 // Kho đang mở: theo tab (sessionStorage); tab mở mới thì lấy kho dùng gần nhất trên máy này của tài khoản (localStorage),
 // không tự rơi về Kho giấy — tránh nhập nhầm vào kho khác khi mở thêm tab.
 const lastKey='mk-last-space-'+(available[0]?.member?.user_id||''),store=(k,v,ls)=>{try{(ls?localStorage:sessionStorage).setItem(k,v)}catch{}};
 const all=available.flatMap(p=>p.spaces.map(s=>({project:p,space:s}))),saved=(()=>{try{return sessionStorage.getItem('mk-current-space')||localStorage.getItem(lastKey)}catch{return null}})();
 // Kho "Sổ quỹ" là sổ chung (ẩn): không hiện ở ô chọn kho khi có kho hàng; mở app vào kho hàng đầu tiên.
 const shownSpaces=all.some(x=>x.space.id!=='soquy')?all.filter(x=>x.space.id!=='soquy'):all;
 let selected=shownSpaces.find(x=>`${x.project.id}/${x.space.id}`===saved)||shownSpaces[0];
 if(!selected)throw Error('Tài khoản chưa được gán kho.');
 store('mk-current-space',`${selected.project.id}/${selected.space.id}`);store(lastKey,`${selected.project.id}/${selected.space.id}`,true);
 const {project,space}=selected,readonly=project.member.role==='report',cashier=project.member.role==='cashier';
 const cacheKey=`mk-cloud-${project.member.user_id}-${space.id}`;
 // Storage of each warehouse: snapshot (one JSON) or rows (one row per record, cached locally).
 const stores=new Map(),storeFor=x=>{const k=x.project.id+'/'+x.space.id;if(!stores.has(k))stores.set(k,openSpaceStore(x.project.client,x.space.id,x.space.storage||'snapshot',`mk-rows-${x.project.member.user_id}-${k}`));return stores.get(k)};
 void dropOtherCaches(`mk-rows-${project.member.user_id}-`);
 // Xin trình duyệt giữ dữ liệu đã tải lâu dài (không tự xoá khi máy thiếu dung lượng), để máy không
 // phải tải lại cả kho (Kho giấy ~25 s). Trình duyệt có thể không đồng ý; app vẫn chạy như thường.
 void (async()=>{try{if(navigator.storage?.persist&&!(await navigator.storage.persisted()))await navigator.storage.persist()}catch{}})();
 const spaceStore=storeFor(selected),rowsMode=spaceStore.kind==='rows';
 if(rowsMode)overlay.innerHTML='<div class="cloud-login-card"><span class="cloud-logo">MK</span><h1>Đang tải dữ liệu…</h1></div>';
 const record=await spaceStore.load();
 let revision=record.revision,pending=null,inflight=false,blocked=false,exiting=false,timer,flight=null,lastError=null,applyState=()=>{};let initial=record.data;
 const recoveryStore=await openRecoveryStore(cacheKey+'-'),tabId=await tabIdentity(),recovery=await findRecovery(recoveryStore,cacheKey,tabId);
 // Row storage keeps only the changed rows as local backup: re-apply them on the latest data.
 if(recovery.record?.rows){
  if(!rowsMode)recovery.record=null;
  else{const {data,skipped}=rebaseOps(record.data,recovery.record.ops);
   if(skipped.length)recoveryStore.setItem(cacheKey+'-archive-'+Date.now(),JSON.stringify({rows:true,ops:skipped,note:'Các dòng đã bị sửa ở nơi khác trước khi bản này được gửi'}));
   recovery.record={base:record.data,revision:record.revision,pending:{data,request:recovery.record.request,confirmed:!!recovery.record.confirmed}};}
 }
 if(recovery.corrupt){recovery.others=[recovery.source];recovery.key+='-new-'+crypto.randomUUID()}
 const oldPending=!readonly&&recovery.record&&(recovery.record.base||Number(recovery.record.revision)===Number(record.revision))?recovery.record:null;
 if(recovery.record&&!oldPending){recovery.others=[...(recovery.others||[]),recovery.source];recovery.key+='-new-'+crypto.randomUUID()}
 sessionStorage.setItem(cacheKey+'-pending-key-'+tabId,recovery.key);
 overlay.remove();document.body.classList.remove('cloud-loading');
 const toolbar=document.createElement('div');toolbar.className='cloud-toolbar';toolbar.innerHTML=`<strong title="${escape(project.member.username)}">${escape(project.member.display_name||project.member.username)}${project.member.baseRole==='ketoan'?` <small class="role-chip">${project.member.role==='admin'?'Kế toán · toàn quyền':'Kế toán'}</small>`:''}</strong><select aria-label="Chọn kho" id="cloud-scope">${shownSpaces.map(x=>`<option value="${x.project.id}/${x.space.id}" ${x===selected?'selected':''}>${escape(x.space.name)}</option>`).join('')}</select><span id="cloud-status" role="status">Đã đồng bộ</span><button id="cloud-retry" hidden>Thử lưu lại</button><button id="cloud-export">Sao lưu</button>${readonly?'':project.member.role==='admin'?(project.member.baseRole==='ketoan'?'':'<button id="cloud-import">Nhập dữ liệu cũ</button>')+'<button id="cloud-users">Tài khoản</button>':''}<button id="cloud-password">Đổi mật khẩu</button><button id="cloud-logout">Đăng xuất</button>`;document.querySelector('.topbar').after(toolbar);
 let storageError=false,retryCount=0,refreshing=false;
 const status=(text,error=false)=>{document.querySelector('#cloud-status').textContent=storageError&&pending?'Bộ nhớ máy không lưu được bản dự phòng. Giữ trang mở và bấm Sao lưu. '+text:text;document.querySelector('#cloud-status').classList.toggle('cloud-error',error||storageError)};
 // Row storage: the local backup of unsynced edits is computed at most every 1.5 s (comparing
 // the whole warehouse after each keystroke froze the sales screen with tens of thousands of invoices).
 let backupTimer=null,backupValue;
 const writeBackup=()=>{backupTimer=null;const value=backupValue=sync.snapshot();try{if(value)recoveryStore.setItem(recovery.key,JSON.stringify({rows:true,revision:value.revision,request:value.pending.request,confirmed:value.pending.confirmed,ops:sync.backupOps(),tabId}));else recoveryStore.removeItem(recovery.key);if(oldPending&&recovery.source!==recovery.key)recoveryStore.removeItem(recovery.source);storageError=false}catch{storageError=true}};
 const backupLater=value=>{backupValue=value;if(!value||value.pending?.confirmed){clearTimeout(backupTimer);writeBackup();return}if(!backupTimer)backupTimer=setTimeout(writeBackup,1500)};
 window.addEventListener('pagehide',()=>{if(backupTimer){clearTimeout(backupTimer);writeBackup()}});
 // Row storage: only the changed rows are compared, checked and sent (RowSync); the open data is
 // patched row by row. The old one-JSON storage keeps the whole-snapshot sync.
 const persist=value=>{pending=sync.pending;if(rowsMode){backupLater(value);return}try{if(value)recoveryStore.setItem(recovery.key,JSON.stringify({...value,tabId}));else recoveryStore.removeItem(recovery.key);if(oldPending&&recovery.source!==recovery.key)recoveryStore.removeItem(recovery.source);storageError=false}catch{storageError=true}};
 const apply=(data,meta={})=>{initial=data;revision=sync.revision;applyState(data,meta)};
 const sync=rowsMode?new RowSync({store:spaceStore.store,record,recovery:oldPending,persist,apply,beforeSave:recomputeAnchors})
  :new SnapshotSync({record,recovery:oldPending,fetchSnapshot:()=>fetchSnapshot(),saveSnapshot:(data,expected,request)=>spaceStore.save(data,expected,request),persist,apply});
 // The open warehouse is only ever pulled together with merging into the open data: a pull that
 // left the open data behind would make the next save undo other sessions' changes.
 if(rowsMode)spaceStore.fetch=async()=>{await sync.pullAbsorb();return {data:spaceStore.store.state(),revision:spaceStore.store.revision}};
 initial=sync.state;pending=sync.pending;
 if(pending)sync.persist(sync.snapshot());
 const fetchSnapshot=()=>spaceStore.fetch();
 // One customer list for all warehouses: customers added or edited here (once saved) are
 // copied to the other warehouses this login can open. Remote updates only move the baseline.
 let sharedBase=structuredClone(sync.base?.customers||initial?.customers||[]),sharing=Promise.resolve();
 const resetShared=()=>{sharedBase=structuredClone(sync.base?.customers||[])};
 const shareCustomers=()=>{
  if(readonly||blocked||all.length<2||!sync.base?.sharedCustomers)return; // after the one-time merge only
  const now=sync.base?.customers||[],changed=changedCustomers(sharedBase,now);sharedBase=structuredClone(now);if(!changed.length)return;
  sharing=sharing.then(async()=>{for(const x of all){if(x===selected)continue;try{await updateSpace(x.space.id,next=>next.sharedCustomers?upsertShared(next,changed,{matchByName:true}):null)}catch(error){console.warn('share customers',x.space.id,error);status('Chưa chép khách hàng sang '+x.space.name+': '+syncMessage(error),true)}}});
 };
 const flush=()=>{
  if(inflight)return flight;
  if(blocked||readonly)return Promise.resolve(false);
  if(!pending)return Promise.resolve(true);
  inflight=true;status('Đang lưu lên cloud…');
  flight=(async()=>{
   try{
    await sync.flush();pending=sync.pending;lastError=null;retryCount=0;
    try{shareCustomers()}catch(e){console.warn(e)}
    status(pending?'Đang lưu thay đổi tiếp…':'Đã đồng bộ');document.querySelector('#cloud-retry').hidden=true;
    return true;
   }catch(error){pending=sync.pending;lastError=error;status('Chưa lưu: '+syncMessage(error),true);document.querySelector('#cloud-retry').hidden=false;
    if(isTransient(error)&&!exiting){clearTimeout(timer);timer=setTimeout(drain,Math.min(30000,1000*2**Math.min(retryCount++,5))+Math.random()*500)}return false}
   finally{inflight=false;flight=null}
  })();return flight;
 };
 const drain=async()=>{clearTimeout(timer);do{if(!await flush())break}while(pending&&!exiting)};
 const enqueue=(data,confirmed=false)=>{if(readonly||blocked)throw Error('Tài khoản không có quyền lưu dữ liệu.');if(!rowsMode)recomputeAnchors(data);sync.enqueue(data,{confirmed});pending=sync.pending;status(pending?'Chưa đồng bộ…':'Đã đồng bộ');clearTimeout(timer);if(pending)timer=setTimeout(drain,450)};
 const commit=async data=>{enqueue(data,true);clearTimeout(timer);while(pending||inflight){if(!await flush())throw lastError||Error('Chưa lưu được dữ liệu.');}return initial};
 const importCustomers=async(records,{includeDebt})=>{
  if(readonly||blocked)throw Error('Tài khoản này không thể nhập khách hàng.');
  clearTimeout(timer);
  if(inflight)throw Error('Ứng dụng đang đồng bộ dữ liệu. Hãy đợi vài giây rồi bấm nhập lại.');
  if(pending)await flush();
  if(pending)throw Error('Dữ liệu đang sửa chưa lưu lên cloud. Hãy kiểm tra trạng thái đồng bộ phía trên rồi thử lại.');
  status('Đang nhập khách hàng lên cloud…');
  try{
   const result=await commitCustomerImport(records,{includeDebt,makeId:()=>`c-${crypto.randomUUID()}`,fetchSnapshot:()=>spaceStore.fetch(),saveSnapshot:(data,expectedRevision)=>spaceStore.save(data,expectedRevision,crypto.randomUUID())});
   sync.acceptRemote({data:result.state,revision:result.revision});status('Đã đồng bộ');
   shareCustomers();
   return result;
  }catch(error){status('Nhập khách hàng thất bại: '+error.message,true);throw error}
 };
 let getState=()=>initial;
 toolbar.querySelector('#cloud-retry').onclick=drain;
 const reloadButton=document.createElement('button');reloadButton.textContent='Tải dữ liệu mới';toolbar.append(reloadButton);
 const safeToRefresh=()=>!document.activeElement?.matches('input,textarea,select,[contenteditable="true"]')&&!document.querySelector('.modal:not(.hidden),.commerce-overlay,.cloud-users');
 const refresh=async(manual=false)=>{
  if(refreshing||inflight||pending||exiting||blocked)return;
  if(!manual&&(document.hidden||!safeToRefresh()))return;
  if(manual&&!safeToRefresh()){status('Hãy đóng phiếu đang nhập trước khi tải dữ liệu mới.');return}
  refreshing=true;
  try{
   const {data:meta,error}=await project.client.from('mk_spaces').select('revision').eq('id',space.id).single();if(error)throw error;
   if(Number(meta.revision)!==Number(sync.revision)&&rowsMode){
    if(await sync.pullRemote()){resetShared();if(!readonly&&!blocked&&recomputeAnchors(sync.state))enqueue(sync.state);if(safeToRefresh())applyState(sync.state,{remote:true,live:true})}
    if(!pending)status('Đã đồng bộ');
   }else if(Number(meta.revision)!==Number(sync.revision)){
    const latest=await fetchSnapshot();
    if(!pending&&!inflight&&safeToRefresh()){
     sync.acceptRemote(latest);resetShared();applyState(sync.state,{remote:true});status('Đã đồng bộ');
    }
   }else if(!pending)status('Đã đồng bộ');
  }catch(error){if(!pending)status('Chưa tải được dữ liệu mới: '+syncMessage(error),true)}finally{refreshing=false}
 };
 reloadButton.onclick=()=>refresh(true);
 const conflictButton=document.createElement('button');conflictButton.textContent='Sao lưu & tải bản mới';toolbar.append(conflictButton);
 conflictButton.onclick=async()=>{
  if(inflight)await flight;
  if(!pending)return refresh(true);
  if(!confirm('Tải bản sao lưu dữ liệu đang sửa, sau đó mở bản mới nhất? Các thay đổi chưa đồng bộ cần được đối chiếu và nhập lại.'))return;
  try{
   await fetchSnapshot();download(sync.state,`minh-khoa-${space.id}-ban-dang-sua.json`);
   // Keep an additional recoverable archive before releasing this tab's queue.
   recoveryStore.setItem(cacheKey+'-archive-'+Date.now(),JSON.stringify(sync.snapshot()));
   recoveryStore.removeItem(recovery.key);await recoveryStore.flush?.();exiting=true;blocked=true;clearTimeout(timer);location.reload();
  }catch(error){status('Chưa thay dữ liệu: '+syncMessage(error),true)}
 };
 if(recovery.others?.length){const recoverButton=document.createElement('button');recoverButton.textContent=`Bản chưa lưu khác (${recovery.others.length})`;toolbar.append(recoverButton);recoverButton.onclick=()=>{for(const key of recovery.others){const raw=recoveryStore.getItem(key);if(!raw)continue;let value;try{value=JSON.parse(raw)}catch{value={raw}}download(value.pending?.data||value.data||value,'minh-khoa-ban-chua-luu-'+Date.now()+'.json')}}}
 window.addEventListener('online',()=>{retryCount=0;if(pending)void drain();else void refresh()});
 window.addEventListener('offline',()=>status('Mất kết nối. Giữ trang mở; hệ thống sẽ thử lại khi có mạng.',true));
 window.addEventListener('focus',()=>{if(pending&&isTransient(lastError))void drain();else void refresh()});
 setInterval(()=>void refresh(),20000);
 for(const p of clients)p.client.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT'&&!exiting){blocked=true;exiting=true;clearTimeout(timer);sessionStorage.setItem(LOGOUT_MARKER,'1');setTimeout(()=>location.reload(),0)}});
 toolbar.querySelector('#cloud-export').onclick=()=>download(getState(),`minh-khoa-${space.id}-${new Date().toISOString().slice(0,10)}.json`);
 toolbar.querySelector('#cloud-scope').onchange=async event=>{clearTimeout(timer);await flush();if(pending){event.target.value=`${project.id}/${space.id}`;return alert('Cần lưu xong dữ liệu trước khi đổi kho.')}store('mk-current-space',event.target.value);store(lastKey,event.target.value,true);location.reload()};
 toolbar.querySelector('#cloud-logout').onclick=async()=>{clearTimeout(timer);await flush();if(pending){if(!confirm('Dữ liệu chưa đồng bộ. Tải bản sao lưu đang sửa rồi đăng xuất?'))return;download(sync.state,`minh-khoa-${space.id}-chua-dong-bo.json`)}sessionStorage.setItem(LOGOUT_MARKER,'1');exiting=true;await logoutEveryProject(clients,localStorage);sessionStorage.removeItem('mk-current-space');location.reload()};
 toolbar.querySelector('#cloud-password').onclick=()=>{const password=prompt('Nhập mật khẩu mới (tối thiểu 12 ký tự)');if(!password)return;if(password.length<12)return alert('Mật khẩu tối thiểu 12 ký tự.');void(async()=>{const errors=[];for(const p of available){const {error}=await p.client.auth.updateUser({password});if(error)errors.push(p.name+': '+error.message)}alert(errors.length?errors.join('\n'):'Đã đổi mật khẩu.')})()};
 toolbar.querySelector('#cloud-users')?.addEventListener('click',()=>manageAccounts(available,project.member.username));
 toolbar.querySelector('#cloud-import')?.addEventListener('click',()=>{const input=document.createElement('input');input.type='file';input.accept='.json';input.onchange=async()=>{try{const data=JSON.parse(await input.files[0].text());for(const key of ['products','customers','orders','inventoryDocs','drafts'])if(!Array.isArray(data[key]))throw Error('File không đúng bản sao lưu Minh Khoa.');if(!confirm(`Nhập file vào ${space.name}? Dữ liệu hiện có của vùng này sẽ được thay thế.`))return;download(getState(),`minh-khoa-${space.id}-truoc-nhap.json`);enqueue(data);clearTimeout(timer);await flush();if(!pending)location.reload()}catch(error){alert(error.message)}};input.click()});
 // Sếp (chỉ xem) trên điện thoại: thanh tab cố định ở đáy thay cho menu ☰ (CSS body.role-report).
 const bossTabs=()=>{document.body.classList.add('role-report');let bar=document.querySelector('.boss-tabs');
  if(!bar){bar=document.createElement('nav');bar.className='boss-tabs';bar.setAttribute('aria-label','Chuyển trang');
   bar.innerHTML=[['reports','▤','Tổng quan'],['customers','♙','Khách hàng'],['products','◇','Hàng hoá'],['accounting','∑','Hạch toán']].map(([v,i,t])=>`<button type="button" data-boss-nav="${v}"><span aria-hidden="true">${i}</span>${t}</button>`).join('');
   bar.onclick=e=>{const b=e.target.closest('[data-boss-nav]');if(b){document.querySelector(`.nav-item[data-nav="${b.dataset.bossNav}"]`)?.click();scrollTo(0,0)}};document.body.append(bar)}
  const cur=document.querySelector('.nav-item.active')?.dataset.nav;bar.querySelectorAll('[data-boss-nav]').forEach(b=>b.classList.toggle('active',b.dataset.bossNav===cur))};
 const applyRights=()=>{if(project.member.role!=='admin')document.querySelectorAll('.admin-only,[data-nav="activity"]').forEach(e=>e.hidden=true);if(readonly){document.querySelectorAll('#add-product,#import-xlsx,[data-open],[data-edit],[data-cash-new],#cash-add-bank,[data-nav="sales"],[data-nav="purchase"],[data-nav="suppliers"],[data-nav="cashbook"],[data-nav="documents"],[data-nav="home"]').forEach(e=>e.hidden=true);const acc=document.querySelector('[data-nav="accounting"]');if(acc)acc.hidden=false;document.querySelectorAll('[data-acct-cost]').forEach(e=>e.hidden=true);bossTabs()}if(cashier){document.querySelector('#goods-menu')?.setAttribute('hidden','');document.querySelectorAll('[data-nav]').forEach(e=>{if(!['home','cashbook','reports'].includes(e.dataset.nav))e.hidden=true})}};
 new MutationObserver(applyRights).observe(document.querySelector('#app'),{childList:true,subtree:true});applyRights();
 window.addEventListener('beforeunload',event=>{if(pending&&!exiting){event.preventDefault();event.returnValue=''}});
 if(pending)setTimeout(drain,0);
 // Read-only snapshot of every warehouse this login can open (admin/report: all of them).
 const loadAllSpaces=async()=>Promise.all(all.map(async x=>{
  if(x===selected)return {id:x.space.id,name:x.space.name,data:getState()};
  const {data}=await storeFor(x).fetch();
  return {id:x.space.id,name:x.space.name,data};
 }));
 // Write to any warehouse this login can open: fetch latest, apply mutate(data), save with
 // the revision check; retried on a concurrent save. The open warehouse is flushed first.
 const updateSpace=async(spaceId,mutate)=>{
  const x=all.find(e=>e.space.id===spaceId);if(!x)throw Error('Không có quyền vào kho '+spaceId+'.');
  if(readonly||blocked)throw Error('Tài khoản chỉ được xem.');
  const current=x===selected;
  if(current){clearTimeout(timer);if(inflight)await flight;if(pending)await flush();if(pending)throw Error('Dữ liệu đang sửa chưa lưu lên cloud. Hãy đợi đồng bộ xong rồi thử lại.')}
  for(let attempt=0;attempt<4;attempt++){
   const st=storeFor(x),row=await st.fetch();
   const next=structuredClone(row.data),result=mutate(next);recomputeAnchors(next);
   let revision;
   try{revision=await st.save(next,Number(row.revision),crypto.randomUUID())}catch(error){if(error.code==='40001'&&attempt<3)continue;throw error}
   if(current){sync.acceptRemote({data:next,revision});resetShared();status('Đã đồng bộ')}
   return {result,data:next};
  }
  throw Error('Kho đang được sửa ở nơi khác. Hãy thử lại.');
 };
 // Latest saved data of a warehouse, straight from the server (the open one is flushed first).
 const readSpace=async spaceId=>{
  const x=all.find(e=>e.space.id===spaceId);if(!x)throw Error('Không có quyền vào kho '+spaceId+'.');
  if(x===selected){clearTimeout(timer);if(inflight)await flight;if(pending)await flush();if(pending)throw Error('Dữ liệu đang sửa chưa lưu lên cloud. Hãy đợi đồng bộ xong rồi thử lại.')}
  const {data}=await storeFor(x).fetch();
  return {id:spaceId,name:x.space.name,data};
 };
 // Imported invoice history (table mk_history), read on demand.
 const historyClient=spaceId=>{const x=all.find(e=>e.space.id===spaceId);if(!x)throw Error('Không có quyền vào kho '+spaceId+'.');return x.project.client};
 // Sổ nhật ký (table mk_activity): newest first, filtered on the server, across warehouses.
 const activity={
  spaces:()=>all.map(x=>({id:x.space.id,name:x.space.name})),
  async query({spaceIds,from,to,actor='',feature='',search='',page=1,size=100}){
   const byProject=new Map();for(const id of spaceIds){const x=all.find(e=>e.space.id===id);if(!x)continue;if(!byProject.has(x.project))byProject.set(x.project,[]);byProject.get(x.project).push(id)}
   const single=byProject.size===1,start=single?(page-1)*size:0,need=single?size:Math.min(1000,page*size);let total=0;const rows=[];
   await Promise.all([...byProject].map(async([p,ids])=>{
    let q=p.client.from('mk_activity').select('id,scope,actor_name,at,feature,action,summary,detail,revision',{count:'exact'}).in('scope',ids);
    if(from)q=q.gte('at',from+'T00:00:00+07:00');if(to)q=q.lte('at',to+'T23:59:59.999+07:00');
    if(actor)q=q.eq('actor_name',actor);if(feature)q=q.eq('feature',feature);if(search)q=q.ilike('summary','%'+search.replace(/[%_\\]/g,m=>'\\'+m)+'%');
    const {data,error,count}=await q.order('at',{ascending:false}).order('id',{ascending:false}).range(start,start+need-1);if(error)throw error;
    total+=count||0;rows.push(...data);
   }));
   rows.sort((a,b)=>new Date(b.at)-new Date(a.at)||Number(b.id)-Number(a.id));
   return {rows:single?rows:rows.slice((page-1)*size,page*size),total,capped:!single&&page*size>1000};
  },
  // Người lập một chứng từ: các dòng nhật ký có số phiếu, sớm nhất trước (doc-creator.js chọn dòng).
  async creatorRows(no){
   const projects=[...new Set(all.map(x=>x.project))],rows=[];
   await Promise.all(projects.map(async p=>{const {data,error}=await p.client.from('mk_activity').select('actor_name,action,summary,at').ilike('summary','%'+no.replace(/[%_\\]/g,m=>'\\'+m)+'%').order('at',{ascending:true}).limit(40);if(!error&&data)rows.push(...data)}));
   return rows;
  }
 };
 const history={
  async import(spaceId,rows,batchId,source,onProgress=()=>{}){
   const total={inserted:0,updated:0,skipped:0};
   for(let i=0;i<rows.length;i+=300){
    const {data,error}=await historyClient(spaceId).rpc('mk_history_import',{p_scope:spaceId,p_batch:batchId,p_rows:rows.slice(i,i+300),p_source:source});
    if(error)throw error;for(const k in total)total[k]+=data[k];onProgress(Math.min(rows.length,i+300),rows.length);
   }
   return total;
  },
  async deleteBatch(spaceId,batchId){const {data,error}=await historyClient(spaceId).rpc('mk_history_delete_batch',{p_scope:spaceId,p_batch:batchId});if(error)throw error;return data},
  // The API returns at most 1000 rows per request: read page by page up to `limit`.
  // The result array carries .total = number of matching invoices on the server.
  async query({customerId='',productId='',from='',to='',invoiceNo='',limit=10000,count=true,offset:start=0}={}){
   const page=(offset,count)=>{
    let q=historyClient(space.id).from('mk_history').select('invoice_no,version,sold_at,customer_code,customer_name,customer_id,note,total,invoice_total,split,lines',count?{count:'exact'}:undefined).eq('scope',space.id).order('sold_at',{ascending:false}).order('invoice_no',{ascending:false});
    if(customerId)q=q.eq('customer_id',customerId);
    if(productId)q=q.contains('lines',JSON.stringify([{productId}])); // chuỗi JSON: mảng JS bị gửi thành mảng Postgres {…} và lỗi
    if(invoiceNo)q=q.ilike('invoice_no','%'+invoiceNo.replace(/[%_\\]/g,'')+'%');
    if(from)q=q.gte('sold_at',from+'T00:00:00+07:00');if(to)q=q.lte('sold_at',to+'T23:59:59+07:00');
    return q.range(offset,Math.min(start+limit,offset+1000)-1);
   };
   const out=[];let total=null;
   for(let offset=start;offset<start+limit;offset+=1000){
    const {data,error,count:n}=await page(offset,count&&offset===start);if(error)throw error;
    if(offset===start)total=n??null;out.push(...data);if(data.length<1000)break;
   }
   out.total=total??out.length;return out;
  },
  async range(){const c=historyClient(space.id),pick=async asc=>{const {data,error}=await c.from('mk_history').select('sold_at').eq('scope',space.id).order('sold_at',{ascending:asc}).limit(1);if(error)throw error;return data[0]?.sold_at||''};const [first,last]=await Promise.all([pick(true),pick(false)]);return {first,last}},
 };
 // Period close: archived documents (mk_archive) and one row per close (mk_periods).
 const rpc=async(spaceId,name,args)=>{const {data,error}=await historyClient(spaceId).rpc(name,args);if(error)throw error;return data};
 const archive={
  async periods(spaceId){const {data,error}=await historyClient(spaceId).from('mk_periods').select('id,scope,through,status,info,created_at,closed_at,reopened_at').eq('scope',spaceId).order('through',{ascending:false}).limit(240);if(error)throw error;return data},
  begin:(spaceId,periodId,through,info)=>rpc(spaceId,'mk_period_begin',{p_scope:spaceId,p_period:periodId,p_through:through,p_info:info}),
  async put(spaceId,periodId,rows,onProgress=()=>{}){let n=0;for(let i=0;i<rows.length;i+=250){n+=await rpc(spaceId,'mk_archive_put',{p_scope:spaceId,p_period:periodId,p_rows:rows.slice(i,i+250)});onProgress(Math.min(rows.length,i+250),rows.length)}return n},
  finalize:(spaceId,periodId,info={})=>rpc(spaceId,'mk_period_finalize',{p_scope:spaceId,p_period:periodId,p_info:info}),
  abort:(spaceId,periodId)=>rpc(spaceId,'mk_period_abort',{p_scope:spaceId,p_period:periodId}),
  reopen:(spaceId,periodId,reason='')=>rpc(spaceId,'mk_period_reopen',{p_scope:spaceId,p_period:periodId,p_reason:reason}),
  async rows(spaceId,periodId,onProgress=()=>{}){const out=[];for(let from=0;;from+=1000){const {data,error}=await historyClient(spaceId).from('mk_archive').select('kind,doc_id,doc_no,doc_date,customer_id,amount,data').eq('period_id',periodId).order('doc_id').range(from,from+999);if(error)throw error;out.push(...data);onProgress(out.length);if(data.length<1000)return out}},
  // Một trang (tối đa `limit` dòng) của một kỳ, thứ tự cố định (khoá chính là scope + kind + doc_id): để trang
  // Tổng quan tải nhiều trang cùng lúc mà không lặp / sót dòng ở ranh giới.
  async page(spaceId,periodId,from,limit=1000){const {data,error}=await historyClient(spaceId).from('mk_archive').select('kind,doc_id,doc_no,doc_date,customer_id,amount,data').eq('period_id',periodId).order('doc_id').order('kind').range(from,from+limit-1);if(error)throw error;return data},
  async query({spaceId=space.id,periods,kinds,from='',to='',customerId='',search='',limit=500}={}){
   let q=historyClient(spaceId).from('mk_archive').select('kind,doc_id,doc_no,doc_date,customer_id,amount,data').eq('scope',spaceId).order('doc_date',{ascending:false}).order('doc_no',{ascending:false}).limit(limit);
   if(periods)q=q.in('period_id',periods);if(kinds?.length)q=q.in('kind',kinds);if(from)q=q.gte('doc_date',from);if(to)q=q.lte('doc_date',to);if(customerId)q=q.eq('customer_id',customerId);if(search)q=q.ilike('doc_no','%'+search.replace(/[%_]/g,'')+'%');
   const {data,error}=await q;if(error)throw error;return data;
  },
 };
 const spaceIds=all.map(x=>x.space.id);
 return {state:initial,key:cacheKey,role:project.member.role,readonly,cashier,scope:space.id,name:space.name,spaceCount:all.length,loadAllSpaces,readSpace,updateSpace,history,archive,spaceIds,salesSeries:(spaceId,from,to)=>rpc(spaceId,'mk_sales_series',{p_scope:spaceId,p_from:from,p_to:to}),receivable:spaceId=>rpc(spaceId,'mk_receivable',{p_scope:spaceId}),activity,username:project.member.username,displayName:project.member.display_name||project.member.username,baseRole:project.member.baseRole,userId:project.member.user_id,live:rowsMode,save:enqueue,commit,importCustomers,attach(fn,apply){getState=fn;applyState=apply||(()=>{});applyRights()}};
}

