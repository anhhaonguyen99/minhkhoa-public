-- Period close ("Chốt sổ theo kỳ").
-- Documents dated on or before the closing date move out of the warehouse snapshot
-- (mk_spaces.data) into mk_archive, one row per document. mk_periods keeps one row per
-- close with the balances carried forward and what is needed to reopen it.
-- Flow (client): period_begin -> archive_put (chunks) -> save snapshot -> period_finalize.
-- Reopen (latest period only): restore snapshot from mk_archive -> period_reopen.

create table if not exists public.mk_periods (
  id uuid primary key,
  scope text not null references public.mk_spaces(id),
  through date not null,                    -- documents dated <= through are archived
  status text not null default 'draft' check (status in ('draft','closed','reopened')),
  info jsonb not null default '{}'::jsonb,  -- counts, totals, carried balances, restore data
  created_by uuid,
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  reopened_at timestamptz
);
create index if not exists mk_periods_scope on public.mk_periods(scope, through desc);

create table if not exists public.mk_archive (
  scope text not null references public.mk_spaces(id),
  kind text not null check (kind in ('order','inventory','cash_voucher','cash_entry','ledger','debt_adjustment')),
  doc_id text not null,
  period_id uuid not null references public.mk_periods(id),
  doc_no text not null default '',
  doc_date date not null,
  customer_id text not null default '',
  amount bigint not null default 0,
  data jsonb not null,
  primary key (scope, kind, doc_id)
);
create index if not exists mk_archive_date on public.mk_archive(scope, doc_date desc);
create index if not exists mk_archive_customer on public.mk_archive(scope, customer_id, doc_date desc);
create index if not exists mk_archive_period on public.mk_archive(period_id);
create index if not exists mk_archive_no on public.mk_archive(scope, doc_no);

alter table public.mk_periods enable row level security;
alter table public.mk_archive enable row level security;
revoke all on public.mk_periods, public.mk_archive from anon, authenticated;
grant select on public.mk_periods, public.mk_archive to authenticated;
grant all on public.mk_periods, public.mk_archive to service_role;
drop policy if exists periods_read on public.mk_periods;
create policy periods_read on public.mk_periods for select to authenticated using (
  exists (select 1 from public.mk_members m where m.user_id=(select auth.uid()) and m.active and (m.scope='*' or m.scope=mk_periods.scope))
);
drop policy if exists archive_read on public.mk_archive;
create policy archive_read on public.mk_archive for select to authenticated using (
  exists (select 1 from public.mk_members m where m.user_id=(select auth.uid()) and m.active and (m.scope='*' or m.scope=mk_archive.scope))
);

create or replace function mk_private.require_admin()
returns void language plpgsql security definer set search_path='' as $$
begin
  if not exists (select 1 from public.mk_members where user_id=auth.uid() and active and role='admin') then
    raise exception 'Chỉ admin được chốt hoặc mở lại sổ.' using errcode='42501';
  end if;
end $$;
revoke all on function mk_private.require_admin() from public,anon,authenticated;

-- Start a close. A leftover draft of an interrupted close is removed first, unless the
-- snapshot already points to it (the snapshot was saved): then it is finalized instead.
create or replace function mk_private.period_begin(p_scope text, p_period uuid, p_through date, p_info jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare d record; current_period text; last_through date;
begin
  perform mk_private.require_admin();
  select data->'periodClose'->>'periodId' into current_period from public.mk_spaces where id=p_scope for update;
  if not found then raise exception 'UNKNOWN_SCOPE'; end if;
  for d in select id from public.mk_periods where scope=p_scope and status='draft' loop
    if d.id::text=current_period then
      update public.mk_periods set status='closed',closed_at=now() where id=d.id;
    else
      delete from public.mk_history where scope=p_scope and batch_id=d.id;
      delete from public.mk_archive where period_id=d.id;
      delete from public.mk_periods where id=d.id;
    end if;
  end loop;
  select max(through) into last_through from public.mk_periods where scope=p_scope and status='closed';
  if last_through is not null and p_through<=last_through then
    raise exception 'Kỳ đến % đã chốt. Chọn ngày sau ngày chốt gần nhất.', to_char(last_through,'DD/MM/YYYY');
  end if;
  insert into public.mk_periods(id,scope,through,status,info,created_by) values(p_period,p_scope,p_through,'draft',coalesce(p_info,'{}'::jsonb),auth.uid());
end $$;

create or replace function mk_private.archive_put(p_scope text, p_period uuid, p_rows jsonb)
returns int language plpgsql security definer set search_path='' as $$
declare p public.mk_periods; r jsonb; n int:=0; owner uuid;
begin
  perform mk_private.require_admin();
  select * into p from public.mk_periods where id=p_period;
  if not found or p.scope<>p_scope or p.status<>'draft' then raise exception 'Kỳ chốt không hợp lệ hoặc đã kết thúc. Hãy chốt lại.'; end if;
  if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)>1000 then raise exception 'INVALID_ROWS'; end if;
  for r in select value from jsonb_array_elements(p_rows) loop
    if coalesce(r->>'doc_id','')='' or (r->>'doc_date')::date>p.through or jsonb_typeof(r->'data')<>'object' then raise exception 'INVALID_ROW %', r->>'doc_id'; end if;
    select period_id into owner from public.mk_archive where scope=p_scope and kind=r->>'kind' and doc_id=r->>'doc_id';
    if found and owner<>p_period then raise exception 'Chứng từ % đã nằm trong một kỳ chốt khác.', coalesce(nullif(r->>'doc_no',''),r->>'doc_id'); end if;
    insert into public.mk_archive(scope,kind,doc_id,period_id,doc_no,doc_date,customer_id,amount,data)
    values(p_scope,r->>'kind',r->>'doc_id',p_period,coalesce(r->>'doc_no',''),(r->>'doc_date')::date,coalesce(r->>'customer_id',''),coalesce((r->>'amount')::bigint,0),r->'data')
    on conflict (scope,kind,doc_id) do update set doc_no=excluded.doc_no,doc_date=excluded.doc_date,customer_id=excluded.customer_id,amount=excluded.amount,data=excluded.data;
    n:=n+1;
  end loop;
  return n;
end $$;

-- Called after the snapshot was saved. Checks the snapshot points to this period and that
-- every document announced in info.counts reached the archive.
create or replace function mk_private.period_finalize(p_scope text, p_period uuid, p_info jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.mk_periods; current_period text; k text; expected int; actual int; counts jsonb:='{}'::jsonb;
begin
  perform mk_private.require_admin();
  select * into p from public.mk_periods where id=p_period for update;
  if not found or p.scope<>p_scope then raise exception 'Kỳ chốt không hợp lệ.'; end if;
  if p.status='closed' then return jsonb_build_object('status','closed'); end if;
  if p.status<>'draft' then raise exception 'Kỳ chốt không hợp lệ.'; end if;
  select data->'periodClose'->>'periodId' into current_period from public.mk_spaces where id=p_scope;
  if current_period is distinct from p_period::text then raise exception 'Dữ liệu kho chưa được lưu với kỳ chốt này.'; end if;
  for k,expected in select key,value::int from jsonb_each_text(coalesce(p.info->'counts','{}'::jsonb)) loop
    select count(*) into actual from public.mk_archive where period_id=p_period and kind=k;
    if actual<>expected then raise exception 'Lưu trữ thiếu chứng từ loại % (% / %).', k, actual, expected; end if;
    counts:=counts||jsonb_build_object(k,actual);
  end loop;
  update public.mk_periods set status='closed',closed_at=now(),info=info||(coalesce(p_info,'{}'::jsonb)-'counts') where id=p_period;
  return jsonb_build_object('status','closed','counts',counts);
end $$;

-- Reopen the latest closed period after the client restored its documents into the
-- snapshot: removes its archive rows and the sales history rows written by the close.
create or replace function mk_private.period_reopen(p_scope text, p_period uuid)
returns int language plpgsql security definer set search_path='' as $$
declare p public.mk_periods; current_period text; n int;
begin
  perform mk_private.require_admin();
  select * into p from public.mk_periods where id=p_period for update;
  if not found or p.scope<>p_scope or p.status<>'closed' then raise exception 'Kỳ chốt không hợp lệ.'; end if;
  if exists (select 1 from public.mk_periods where scope=p_scope and status in ('closed','draft') and through>p.through) then
    raise exception 'Chỉ mở lại được kỳ chốt gần nhất.';
  end if;
  select data->'periodClose'->>'periodId' into current_period from public.mk_spaces where id=p_scope;
  if current_period=p_period::text then raise exception 'Dữ liệu kho chưa được khôi phục.'; end if;
  delete from public.mk_history where scope=p_scope and batch_id=p_period;
  delete from public.mk_archive where period_id=p_period;
  get diagnostics n = row_count;
  update public.mk_periods set status='reopened',reopened_at=now() where id=p_period;
  return n;
end $$;

do $$
declare f text;
begin
  foreach f in array array['period_begin(text,uuid,date,jsonb)','archive_put(text,uuid,jsonb)','period_finalize(text,uuid,jsonb)','period_reopen(text,uuid)'] loop
    execute format('revoke all on function mk_private.%s from public,anon', f);
    execute format('grant execute on function mk_private.%s to authenticated', f);
  end loop;
end $$;

create or replace function public.mk_period_begin(p_scope text, p_period uuid, p_through date, p_info jsonb)
returns void language sql security invoker set search_path='' as $$ select mk_private.period_begin(p_scope,p_period,p_through,p_info); $$;
create or replace function public.mk_archive_put(p_scope text, p_period uuid, p_rows jsonb)
returns int language sql security invoker set search_path='' as $$ select mk_private.archive_put(p_scope,p_period,p_rows); $$;
create or replace function public.mk_period_finalize(p_scope text, p_period uuid, p_info jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path='' as $$ select mk_private.period_finalize(p_scope,p_period,p_info); $$;
create or replace function public.mk_period_reopen(p_scope text, p_period uuid)
returns int language sql security invoker set search_path='' as $$ select mk_private.period_reopen(p_scope,p_period); $$;
do $$
declare f text;
begin
  foreach f in array array['mk_period_begin(text,uuid,date,jsonb)','mk_archive_put(text,uuid,jsonb)','mk_period_finalize(text,uuid,jsonb)','mk_period_reopen(text,uuid)'] loop
    execute format('revoke all on function public.%s from public,anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- Stock adjustments stay protected, but a close may move them to the archive and a
-- reopen may bring the identical document back.
create or replace function mk_private.guard_adjustment()
returns trigger language plpgsql security definer set search_path='' as $$
declare actor_role text; item jsonb; prior jsonb; i integer; docs jsonb; old_map jsonb; new_map jsonb;
begin
 if new.data->'inventoryDocs' is not distinct from old.data->'inventoryDocs' then return new; end if;
 if auth.uid() is null then
   raise exception 'AUTH_REQUIRED' using errcode='42501';
 end if;
 select role into actor_role from public.mk_members where user_id=auth.uid() and active;
 if actor_role is null or actor_role='report' then raise exception 'FORBIDDEN' using errcode='42501'; end if;
 docs:=coalesce(new.data->'inventoryDocs','[]'::jsonb);
 if jsonb_typeof(docs)<>'array' then raise exception 'INVALID_DOCUMENTS'; end if;
 select coalesce(jsonb_object_agg(value->>'id',value),'{}'::jsonb) into old_map from jsonb_array_elements(coalesce(old.data->'inventoryDocs','[]'::jsonb));
 select coalesce(jsonb_object_agg(value->>'id',value),'{}'::jsonb) into new_map from jsonb_array_elements(docs);
 for prior in select value from jsonb_array_elements(coalesce(old.data->'inventoryDocs','[]'::jsonb)) loop
   if prior->>'reason'='Cân đối tồn kho' and prior->>'status' in ('pending','approved') then
     item:=new_map->(prior->>'id');
     if item is null and exists (select 1 from public.mk_archive a where a.scope=new.id and a.kind='inventory' and a.doc_id=prior->>'id' and a.data=prior) then continue; end if;
     if item is null or item->>'reason' is distinct from 'Cân đối tồn kho' then raise exception 'Không được xóa hoặc đổi lý do phiếu cân đối.'; end if;
     if prior->>'status'='approved' and item is distinct from prior and not mk_private.is_merge_relabel(prior,item,new.data->'products') then raise exception 'Phiếu cân đối đã duyệt được khóa sửa.'; end if;
   end if;
 end loop;
 for item,i in select value,(ordinality-1)::integer from jsonb_array_elements(docs) with ordinality loop
   prior:=old_map->(item->>'id');
   if item is not distinct from prior then continue; end if;
   if item->>'reason'='Cân đối tồn kho' then
     if item->>'status'='approved' then
       if prior->>'status'='approved' and mk_private.is_merge_relabel(prior,item,new.data->'products') then continue; end if;
       if prior is null and exists (select 1 from public.mk_archive a where a.scope=new.id and a.kind='inventory' and a.doc_id=item->>'id' and a.data=item) then continue; end if;
       if actor_role<>'admin' or prior->>'status' is distinct from 'pending' then raise exception 'Chỉ admin được duyệt phiếu đang chờ.' using errcode='42501'; end if;
       if (item-'status'-'approvedAt'-'approvedBy') is distinct from (prior-'status'-'approvedAt'-'approvedBy') then raise exception 'Không được sửa nội dung trong khi duyệt.'; end if;
       item:=item||jsonb_build_object('approvedBy',auth.uid(),'approvedAt',now());
       docs:=jsonb_set(docs,array[i::text],item);
     elsif item->>'status' is distinct from 'pending' or item ? 'approvedBy' or item ? 'approvedAt' then
       raise exception 'Phiếu cân đối phải chờ admin duyệt.' using errcode='42501';
     end if;
   elsif item->>'status' in ('pending','approved') then
     raise exception 'Trạng thái duyệt chỉ áp dụng cho phiếu cân đối.';
   end if;
 end loop;
 new.data:=jsonb_set(new.data,'{inventoryDocs}',docs);
 return new;
end $$;
revoke all on function mk_private.guard_adjustment() from public,anon,authenticated;
