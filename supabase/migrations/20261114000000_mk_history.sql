-- History of invoices imported from the previous software (KiotViet exports).
-- Kept out of mk_spaces.data on purpose: thousands of lines per month would make
-- every autosave of the warehouse snapshot slow. Read on demand; written only by
-- admins through the functions below. Stock, debt and cash are never touched.
create table if not exists public.mk_history (
  scope text not null references public.mk_spaces(id),
  invoice_no text not null,                 -- base number, e.g. HD023163 (without .02)
  version int not null default 0,           -- times edited in the old software (.02 -> 2)
  sold_at timestamptz not null,
  customer_code text not null default '',  -- old customer code, e.g. KH000008
  customer_name text not null default '',
  customer_id text not null default '',    -- customer id in mk_spaces.data
  note text not null default '',           -- invoice note
  total bigint not null default 0,          -- total of the lines stored here
  invoice_total bigint not null default 0,  -- total of the whole invoice in the file
  split boolean not null default false,     -- invoice lines were spread over several warehouses
  lines jsonb not null check (jsonb_typeof(lines)='array'), -- [{productId,code,name,group,unit,qty,price,amount,note}]
  source text not null default '',
  batch_id uuid not null,
  imported_by uuid,
  imported_at timestamptz not null default now(),
  primary key (scope, invoice_no)
);
create index if not exists mk_history_customer on public.mk_history(scope, customer_id, sold_at desc);
create index if not exists mk_history_sold on public.mk_history(scope, sold_at desc);
create index if not exists mk_history_batch on public.mk_history(scope, batch_id);
create index if not exists mk_history_lines on public.mk_history using gin (lines jsonb_path_ops);

alter table public.mk_history enable row level security;
revoke all on public.mk_history from anon, authenticated;
grant select on public.mk_history to authenticated;
grant all on public.mk_history to service_role;
drop policy if exists history_read on public.mk_history;
create policy history_read on public.mk_history for select to authenticated using (
  exists (select 1 from public.mk_members m where m.user_id=(select auth.uid()) and m.active and (m.scope='*' or m.scope=mk_history.scope))
);

-- Insert or replace invoices. A row is replaced only by a newer edit (.02 over .01);
-- re-importing the same file changes nothing. Returns {inserted, updated, skipped}.
create or replace function mk_private.history_import(p_scope text, p_batch uuid, p_rows jsonb, p_source text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r jsonb; ins int:=0; upd int:=0; skip int:=0; cur int;
begin
  if not exists (select 1 from public.mk_members where user_id=auth.uid() and active and role='admin') then
    raise exception 'Chỉ admin được nhập chứng từ cũ.' using errcode='42501';
  end if;
  if not exists (select 1 from public.mk_spaces where id=p_scope) then raise exception 'UNKNOWN_SCOPE'; end if;
  if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)>1000 then raise exception 'INVALID_ROWS'; end if;
  for r in select value from jsonb_array_elements(p_rows) loop
    if coalesce(r->>'invoice_no','')='' or jsonb_typeof(r->'lines')<>'array' then raise exception 'INVALID_ROW'; end if;
    select version into cur from public.mk_history where scope=p_scope and invoice_no=r->>'invoice_no' for update;
    if not found then
      insert into public.mk_history(scope,invoice_no,version,sold_at,customer_code,customer_name,customer_id,note,total,invoice_total,split,lines,source,batch_id,imported_by)
      values(p_scope,r->>'invoice_no',coalesce((r->>'version')::int,0),(r->>'sold_at')::timestamptz,coalesce(r->>'customer_code',''),coalesce(r->>'customer_name',''),coalesce(r->>'customer_id',''),coalesce(r->>'note',''),coalesce((r->>'total')::bigint,0),coalesce((r->>'invoice_total')::bigint,0),coalesce((r->>'split')::boolean,false),r->'lines',coalesce(p_source,''),p_batch,auth.uid());
      ins:=ins+1;
    elsif coalesce((r->>'version')::int,0)>cur then
      update public.mk_history set version=coalesce((r->>'version')::int,0),sold_at=(r->>'sold_at')::timestamptz,customer_code=coalesce(r->>'customer_code',''),customer_name=coalesce(r->>'customer_name',''),customer_id=coalesce(r->>'customer_id',''),note=coalesce(r->>'note',''),total=coalesce((r->>'total')::bigint,0),invoice_total=coalesce((r->>'invoice_total')::bigint,0),split=coalesce((r->>'split')::boolean,false),lines=r->'lines',source=coalesce(p_source,''),batch_id=p_batch,imported_by=auth.uid(),imported_at=now()
      where scope=p_scope and invoice_no=r->>'invoice_no';
      upd:=upd+1;
    else
      skip:=skip+1;
    end if;
  end loop;
  return jsonb_build_object('inserted',ins,'updated',upd,'skipped',skip);
end $$;
revoke all on function mk_private.history_import(text,uuid,jsonb,text) from public,anon;
grant execute on function mk_private.history_import(text,uuid,jsonb,text) to authenticated;
create or replace function public.mk_history_import(p_scope text, p_batch uuid, p_rows jsonb, p_source text default '')
returns jsonb language sql security invoker set search_path='' as $$ select mk_private.history_import(p_scope,p_batch,p_rows,p_source); $$;
revoke all on function public.mk_history_import(text,uuid,jsonb,text) from public,anon;
grant execute on function public.mk_history_import(text,uuid,jsonb,text) to authenticated;

-- Undo one import ("Xoá lần nhập này"). Customers/products it created stay.
create or replace function mk_private.history_delete_batch(p_scope text, p_batch uuid)
returns int language plpgsql security definer set search_path='' as $$
declare n int;
begin
  if not exists (select 1 from public.mk_members where user_id=auth.uid() and active and role='admin') then
    raise exception 'Chỉ admin được xoá lần nhập.' using errcode='42501';
  end if;
  delete from public.mk_history where scope=p_scope and batch_id=p_batch;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function mk_private.history_delete_batch(text,uuid) from public,anon;
grant execute on function mk_private.history_delete_batch(text,uuid) to authenticated;
create or replace function public.mk_history_delete_batch(p_scope text, p_batch uuid)
returns int language sql security invoker set search_path='' as $$ select mk_private.history_delete_batch(p_scope,p_batch); $$;
revoke all on function public.mk_history_delete_batch(text,uuid) from public,anon;
grant execute on function public.mk_history_delete_batch(text,uuid) to authenticated;
