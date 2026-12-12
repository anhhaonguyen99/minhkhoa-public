begin;
create schema if not exists mk_private;
revoke all on schema mk_private from public;
grant usage on schema mk_private to authenticated;
create table public.mk_spaces (
 id text primary key check (id in ('giay','nep','khac','soquy')),
 name text not null,
 data jsonb not null default '{}'::jsonb check(jsonb_typeof(data)='object' and octet_length(data::text)<16777216),
 revision bigint not null default 0,
 updated_at timestamptz not null default now()
);
create table public.mk_members (
 user_id uuid primary key references auth.users(id) on delete cascade,
 username text unique not null check(username ~ '^[a-z][a-z0-9_]{2,39}$'),
 role text not null check(role in ('admin','report','accountant','cashier')),
 scope text not null,
 active boolean not null default true,
 check((role in ('admin','report') and scope='*') or (role='accountant' and scope in ('giay','nep','khac')) or (role='cashier' and scope='soquy'))
);
create table public.mk_audit (
 request_id uuid primary key,
 scope text not null references public.mk_spaces(id),
 actor uuid not null,
 revision bigint not null,
 created_at timestamptz not null default now()
);
create index mk_audit_scope_time on public.mk_audit(scope,created_at desc);
alter table public.mk_spaces enable row level security;
alter table public.mk_members enable row level security;
alter table public.mk_audit enable row level security;
revoke all on public.mk_spaces,public.mk_members,public.mk_audit from anon,authenticated;
grant select on public.mk_spaces,public.mk_members to authenticated;
grant all on public.mk_spaces,public.mk_members,public.mk_audit to service_role;
create policy member_self on public.mk_members for select to authenticated using(user_id=(select auth.uid()));
create policy space_read on public.mk_spaces for select to authenticated using(exists(select 1 from public.mk_members m where m.user_id=(select auth.uid()) and m.active and (m.scope='*' or m.scope=mk_spaces.id)));

create function mk_private.commit_state(p_scope text,p_revision bigint,p_data jsonb,p_request uuid)
returns bigint language plpgsql security definer set search_path='' as $$
declare member public.mk_members; current_revision bigint; old_request public.mk_audit;
begin
 if auth.uid() is null then raise exception 'AUTH_REQUIRED' using errcode='42501'; end if;
 select * into member from public.mk_members where user_id=auth.uid() and active;
 if not found or member.role='report' or (member.scope<>'*' and member.scope<>p_scope) then raise exception 'FORBIDDEN' using errcode='42501'; end if;
 if jsonb_typeof(p_data)<>'object' or octet_length(p_data::text)>=16777216 then raise exception 'INVALID_STATE'; end if;
 select revision into current_revision from public.mk_spaces where id=p_scope for update;
 if not found then raise exception 'UNKNOWN_SCOPE'; end if;
 select * into old_request from public.mk_audit where request_id=p_request;
 if found then
   if old_request.actor<>auth.uid() or old_request.scope<>p_scope then raise exception 'FORBIDDEN' using errcode='42501'; end if;
   return current_revision;
 end if;
 if current_revision<>p_revision then raise exception 'REVISION_CONFLICT' using errcode='40001'; end if;
 update public.mk_spaces set data=p_data,revision=revision+1,updated_at=now() where id=p_scope returning revision into current_revision;
 insert into public.mk_audit(request_id,scope,actor,revision) values(p_request,p_scope,auth.uid(),current_revision);
 return current_revision;
end $$;
revoke all on function mk_private.commit_state(text,bigint,jsonb,uuid) from public,anon;
grant execute on function mk_private.commit_state(text,bigint,jsonb,uuid) to authenticated;
create function public.mk_save_state(p_scope text,p_revision bigint,p_data jsonb,p_request uuid)
returns bigint language sql security invoker set search_path='' as $$ select mk_private.commit_state(p_scope,p_revision,p_data,p_request); $$;
revoke all on function public.mk_save_state(text,bigint,jsonb,uuid) from public,anon;
grant execute on function public.mk_save_state(text,bigint,jsonb,uuid) to authenticated;
commit;
