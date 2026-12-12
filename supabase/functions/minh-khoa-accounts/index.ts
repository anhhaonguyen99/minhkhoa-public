import {createClient} from 'npm:@supabase/supabase-js@2.119.0';
import {corsHeaders} from 'npm:@supabase/supabase-js@2.119.0/cors';
const headers={...corsHeaders,'Content-Type':'application/json','Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store'};
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers});
const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
const ROLES=['admin','ketoan','report','accountant','cashier'];
const scopeFor=(role:string,scope:string)=>['admin','ketoan','report'].includes(role)?'*':scope;
const validScope=(role:string,scope:string)=>(['admin','ketoan','report'].includes(role)&&scope==='*')||(role==='accountant'&&['giay','nep','khac'].includes(scope))||(role==='cashier'&&scope==='soquy');
// Sếp (report, chỉ xem) được mật khẩu ngắn hơn: tối thiểu 6 ký tự (mức thấp nhất Supabase Auth cho phép).
const minPass=(role:string)=>role==='report'?6:12;
const cleanName=(v:unknown)=>String(v??'').trim().slice(0,80);
const today=()=>new Date(Date.now()+7*3600e3).toISOString().slice(0,10);
const isAdmin=(m:any)=>m&&m.active&&(m.role==='admin'||(m.role==='ketoan'&&m.full_access&&(!m.full_until||m.full_until>=today())));
async function createAccount(input:any){
 const username=String(input.username||'').trim().toLowerCase(),role=String(input.role),scope=scopeFor(role,String(input.scope||'*'));
 if(!/^[a-z][a-z0-9_]{2,39}$/.test(username)||typeof input.password!=='string'||input.password.length<minPass(role))throw Error(`Tên đăng nhập không hợp lệ hoặc mật khẩu dưới ${minPass(role)} ký tự.`);
 if(!ROLES.includes(role)||!validScope(role,scope))throw Error('Quyền không hợp lệ.');
 if(scope!=='*'){const {data}=await db.from('mk_spaces').select('id').eq('id',scope).maybeSingle();if(!data)throw Error('Kho không thuộc dự án này.');}
 const {data,error}=await db.auth.admin.createUser({email:`${username}@minhkhoa.invalid`,password:input.password,email_confirm:true});if(error)throw error;
 const saved=await db.from('mk_members').insert({user_id:data.user.id,username,role,scope,display_name:cleanName(input.display_name)});if(saved.error){await db.auth.admin.deleteUser(data.user.id);throw saved.error;}return {username,role,scope};
}
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{headers});
 if(req.method!=='POST')return reply({error:'Method not allowed'},405);
 try{
  const input=await req.json();
  const token=req.headers.get('Authorization')?.replace(/^Bearer /i,'')||'';
  const {data:auth,error}=await db.auth.getUser(token);if(error||!auth.user)return reply({error:'Cần đăng nhập'},401);
  const {data:member}=await db.from('mk_members').select('*').eq('user_id',auth.user.id).eq('active',true).maybeSingle();
  if(!isAdmin(member))return reply({error:'Không có quyền quản lý tài khoản'},403);
  const realAdmin=member.role==='admin';
  if(input.action==='list'){const {data,error}=await db.from('mk_members').select('user_id,username,role,scope,active,display_name,full_access,full_until').order('username');if(error)throw error;return reply({users:data});}
  if(input.action==='create'){if(!realAdmin&&input.role==='admin')throw Error('Chỉ admin chính được tạo tài khoản admin.');return reply(await createAccount(input));}
  if(input.action==='update'){
   const q=db.from('mk_members').select('*');
   const {data:target}=await (input.user_id?q.eq('user_id',input.user_id):q.eq('username',String(input.username||'').toLowerCase())).maybeSingle();
   if(!target)return reply({error:'Không tìm thấy tài khoản'},404);
   const self=target.user_id===auth.user.id;
   if(self&&input.active===false)throw Error('Không thể tự khóa tài khoản của mình.');
   if(!realAdmin&&(target.role==='admin'||input.role==='admin'||input.full_access!==undefined))throw Error('Chỉ admin chính được đổi quyền.');
   if(input.password!==undefined){const need=minPass(String(input.role??target.role));if(typeof input.password!=='string'||input.password.length<need)throw Error(`Mật khẩu tối thiểu ${need} ký tự.`);const r=await db.auth.admin.updateUserById(target.user_id,{password:input.password});if(r.error)throw r.error;}
   const patch:any={};
   if(typeof input.active==='boolean')patch.active=input.active;
   if(input.display_name!==undefined)patch.display_name=cleanName(input.display_name);
   if(input.role!==undefined){
    const role=String(input.role),scope=scopeFor(role,String(input.scope||target.scope));
    if(!ROLES.includes(role)||!validScope(role,scope))throw Error('Quyền không hợp lệ.');
    if(self&&role!=='admin'&&target.role==='admin')throw Error('Không thể tự bỏ quyền admin của mình.');
    patch.role=role;patch.scope=scope;if(role!=='ketoan'){patch.full_access=false;patch.full_until=null}
   }
   if(input.full_access!==undefined){
    if((patch.role||target.role)!=='ketoan')throw Error('Chỉ đổi toàn quyền cho tài khoản kế toán.');
    patch.full_access=!!input.full_access;
    const until=input.full_until?String(input.full_until):null;if(until&&!/^\d{4}-\d{2}-\d{2}$/.test(until))throw Error('Ngày hết hạn không hợp lệ.');
    patch.full_until=patch.full_access?until:null;
   }
   if(Object.keys(patch).length){const r=await db.from('mk_members').update(patch).eq('user_id',target.user_id);if(r.error)throw r.error;}
   return reply({ok:true});
  }
  return reply({error:'Thao tác không hợp lệ'},400);
 }catch(error){return reply({error:error instanceof Error?error.message:'Không xử lý được yêu cầu'},400)}
});
