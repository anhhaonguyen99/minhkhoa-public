-- Roles admin / ketoan, employee names, temporary full rights; activity log (sổ nhật ký).
begin;

-- 1. Accounts: "ketoan" works in every warehouse like admin but cannot approve; admin may grant
--    a ketoan full rights (optionally until a date) during the trial period.
alter table public.mk_members add column if not exists display_name text not null default '';
alter table public.mk_members add column if not exists full_access boolean not null default false;
alter table public.mk_members add column if not exists full_until date;
alter table public.mk_members drop constraint if exists mk_members_role_check;
alter table public.mk_members drop constraint if exists mk_members_check;
alter table public.mk_members add constraint mk_members_role_check check(role in ('admin','ketoan','report','accountant','cashier'));
alter table public.mk_members add constraint mk_members_check check(
  (role in ('admin','ketoan','report') and scope='*') or (role='accountant' and scope in ('giay','nep','khac')) or (role='cashier' and scope='soquy'));
alter table public.mk_members add constraint mk_members_display_name_len check(char_length(display_name)<=80);

create or replace function mk_private.admin_rights(p_role text, p_full boolean, p_until date)
returns boolean language sql stable set search_path='' as $$
  select p_role='admin' or (p_role='ketoan' and coalesce(p_full,false) and (p_until is null or p_until>=(now() at time zone 'Asia/Ho_Chi_Minh')::date));
$$;
grant execute on function mk_private.admin_rights(text,boolean,date) to authenticated;

-- 2. Activity log. Rows come from "~log" ops sent with a save (mk_apply_rows): the actor and
--    time are set here, so they cannot be forged; a replayed request writes nothing twice.
create table if not exists public.mk_activity (
  id bigserial primary key,
  scope text not null references public.mk_spaces(id),
  request_id uuid,
  revision bigint,
  actor uuid not null,
  actor_name text not null default '',
  at timestamptz not null default now(),
  feature text not null default '',
  action text not null default '',
  summary text not null default '',
  detail jsonb
);
create index if not exists mk_activity_scope_at on public.mk_activity(scope,at desc);
create index if not exists mk_activity_request on public.mk_activity(request_id);
alter table public.mk_activity enable row level security;
revoke all on public.mk_activity from anon,authenticated;
grant select on public.mk_activity to authenticated;
grant all on public.mk_activity to service_role;
drop policy if exists activity_read on public.mk_activity;
create policy activity_read on public.mk_activity for select to authenticated using(exists(
  select 1 from public.mk_members m where m.user_id=(select auth.uid()) and m.active and m.role in ('admin','ketoan','report','accountant') and (m.scope='*' or m.scope=mk_activity.scope)));

create or replace function mk_private.log_activity(p_scope text, member public.mk_members, p_request uuid, d jsonb)
returns void language plpgsql security definer set search_path='' as $$
begin
  if jsonb_typeof(d)<>'object' or octet_length(d::text)>200000 then raise exception 'INVALID_LOG'; end if;
  insert into public.mk_activity(scope,request_id,actor,actor_name,feature,action,summary,detail)
  values(p_scope,p_request,member.user_id,coalesce(nullif(member.display_name,''),member.username),
    left(coalesce(d->>'feature',''),60),left(coalesce(d->>'action',''),60),left(coalesce(d->>'summary',''),2000),d->'detail');
end $$;
revoke all on function mk_private.log_activity(text,public.mk_members,uuid,jsonb) from public,anon,authenticated;

-- 3. Use admin_rights() wherever the server asked for role='admin', and handle "~log" ops.
do $$
declare fn record; src text; done int:=0;
begin
  for fn in select p.oid,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
            where n.nspname='mk_private' and p.proname in ('history_import','history_delete_batch','require_admin','apply_rows') loop
    src:=pg_get_functiondef(fn.oid);
    src:=replace(src,'where user_id=auth.uid() and active and role=''admin'')','where user_id=auth.uid() and active and mk_private.admin_rights(role,full_access,full_until))');
    if fn.proname='apply_rows' then
      if position('c=''~log''' in src)=0 then
        if position('d:=mk_private.check_inventory_doc(p_scope,prior,d,member.role,auth.uid())' in src)=0
           or position('if coalesce(c,'''')='''' or coalesce(i,'''')='''' then raise exception ''INVALID_OP''; end if;' in src)=0
           or position('insert into public.mk_audit(request_id,scope,actor,revision) values(p_request,p_scope,auth.uid(),current_revision);' in src)=0 then
          raise exception 'apply_rows has an unexpected shape';
        end if;
        src:=replace(src,'d:=mk_private.check_inventory_doc(p_scope,prior,d,member.role,auth.uid())',
          'd:=mk_private.check_inventory_doc(p_scope,prior,d,case when mk_private.admin_rights(member.role,member.full_access,member.full_until) then ''admin'' else member.role end,auth.uid())');
        src:=replace(src,'if coalesce(c,'''')='''' or coalesce(i,'''')='''' then raise exception ''INVALID_OP''; end if;',
          'if c=''~log'' then perform mk_private.log_activity(p_scope,member,p_request,d); continue; end if;'||chr(10)||'    if coalesce(c,'''')='''' or coalesce(i,'''')='''' then raise exception ''INVALID_OP''; end if;');
        src:=replace(src,'insert into public.mk_audit(request_id,scope,actor,revision) values(p_request,p_scope,auth.uid(),current_revision);',
          'insert into public.mk_audit(request_id,scope,actor,revision) values(p_request,p_scope,auth.uid(),current_revision);'||chr(10)||'  update public.mk_activity set revision=current_revision where request_id=p_request;');
      end if;
    end if;
    execute src;done:=done+1;
  end loop;
  if done<4 then raise exception 'expected 4 functions, found %', done; end if;
end $$;

commit;
