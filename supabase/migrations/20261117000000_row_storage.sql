-- Row storage ("lưu trữ theo dòng"). Each record of a warehouse (customer, product,
-- invoice, stock document, ledger/cash entry, draft…) is one row in mk_rows instead of
-- living inside one big JSON snapshot (mk_spaces.data). Top-level values that are not
-- lists of records (invoiceNumbering, periodClose, …) are rows of the pseudo collection '$',
-- stored as {"v": value} so that a null value is not mistaken for a deleted row.
-- The app still works on the same in-memory state: it sends only the rows that changed
-- (mk_apply_rows) and pulls only rows changed since its last pull (mk_pull_rows).
-- mk_spaces.revision stays the optimistic-concurrency counter of a warehouse; after the
-- switch mk_spaces.data is kept untouched as a read-only copy and snapshot saves are refused.

alter table public.mk_spaces add column if not exists storage text not null default 'snapshot' check (storage in ('snapshot','rows'));

create sequence if not exists public.mk_rows_seq;
create table if not exists public.mk_rows (
  scope text not null references public.mk_spaces(id),
  coll text not null,
  id text not null,
  data jsonb,                       -- null when deleted
  deleted boolean not null default false,
  doc_date date,                    -- data.date when it is a yyyy-mm-dd date
  seq bigint not null,              -- change number (pull "since")
  pos bigint not null,              -- creation order = order inside the list
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (scope, coll, id)
);
create index if not exists mk_rows_scope_seq on public.mk_rows(scope, seq);
create index if not exists mk_rows_scope_date on public.mk_rows(scope, coll, doc_date);

alter table public.mk_rows enable row level security;
revoke all on public.mk_rows from anon, authenticated;
grant select on public.mk_rows to authenticated;
grant all on public.mk_rows to service_role;
drop policy if exists rows_read on public.mk_rows;
create policy rows_read on public.mk_rows for select to authenticated using (
  exists (select 1 from public.mk_members m where m.user_id=(select auth.uid()) and m.active and (m.scope='*' or m.scope=mk_rows.scope))
);

create or replace function mk_private.row_date(d jsonb)
returns date language sql immutable set search_path='' as $$
  select case when jsonb_typeof(d)='object' and d->>'date' ~ '^\d{4}-\d{2}-\d{2}$' then (d->>'date')::date end
$$;

-- Value of a top-level key of a warehouse, whatever the storage.
create or replace function mk_private.space_value(p_scope text, p_key text)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when s.storage='rows'
    then (select r.data->'v' from public.mk_rows r where r.scope=s.id and r.coll='$' and r.id=p_key and not r.deleted)
    else s.data->p_key end
  from public.mk_spaces s where s.id=p_scope
$$;
revoke all on function mk_private.space_value(text,text) from public,anon,authenticated;

-- Stock-adjustment protection, per document (same rules as the snapshot trigger):
-- approved adjustments are locked (except a product-merge relabel), only an admin approves
-- a pending one, approval status exists only on adjustments. A document moved to / brought
-- back from the period-close archive unchanged is allowed. Returns the row to store.
create or replace function mk_private.check_inventory_doc(p_scope text, prior jsonb, item jsonb, actor_role text, actor uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare products jsonb;
begin
  if item is not distinct from prior then return item; end if;
  if prior->>'reason'='Cân đối tồn kho' and prior->>'status' in ('pending','approved') then
    if item is null then
      if exists (select 1 from public.mk_archive a where a.scope=p_scope and a.kind='inventory' and a.doc_id=prior->>'id' and a.data=prior) then return null; end if;
      raise exception 'Không được xóa hoặc đổi lý do phiếu cân đối.';
    end if;
    if item->>'reason' is distinct from 'Cân đối tồn kho' then raise exception 'Không được xóa hoặc đổi lý do phiếu cân đối.'; end if;
  end if;
  if item is null then return null; end if;
  if item->>'reason'='Cân đối tồn kho' then
    if item->>'status'='approved' then
      if prior->>'status'='approved' then
        select coalesce(jsonb_agg(r.data),'[]'::jsonb) into products from public.mk_rows r where r.scope=p_scope and r.coll='products' and not r.deleted;
        if mk_private.is_merge_relabel(prior,item,products) then return item; end if;
        raise exception 'Phiếu cân đối đã duyệt được khóa sửa.';
      end if;
      if prior is null and exists (select 1 from public.mk_archive a where a.scope=p_scope and a.kind='inventory' and a.doc_id=item->>'id' and a.data=item) then return item; end if;
      if actor_role<>'admin' or prior->>'status' is distinct from 'pending' then raise exception 'Chỉ admin được duyệt phiếu đang chờ.' using errcode='42501'; end if;
      if (item-'status'-'approvedAt'-'approvedBy') is distinct from (prior-'status'-'approvedAt'-'approvedBy') then raise exception 'Không được sửa nội dung trong khi duyệt.'; end if;
      return item||jsonb_build_object('approvedBy',actor,'approvedAt',now());
    elsif item->>'status' is distinct from 'pending' or item ? 'approvedBy' or item ? 'approvedAt' then
      raise exception 'Phiếu cân đối phải chờ admin duyệt.' using errcode='42501';
    end if;
  elsif item->>'status' in ('pending','approved') then
    raise exception 'Trạng thái duyệt chỉ áp dụng cho phiếu cân đối.';
  end if;
  return item;
end $$;
revoke all on function mk_private.check_inventory_doc(text,jsonb,jsonb,text,uuid) from public,anon,authenticated;

-- Apply a batch of row changes atomically.
-- p_ops: [{"c":collection,"i":id,"d":data}] ; "d": null deletes the row.
-- Same contract as mk_save_state: optimistic revision (40001 on conflict), idempotent request.
create or replace function mk_private.apply_rows(p_scope text, p_revision bigint, p_ops jsonb, p_request uuid)
returns bigint language plpgsql security definer set search_path='' as $$
declare member public.mk_members; current_revision bigint; mode text; old_request public.mk_audit;
  op jsonb; c text; i text; d jsonb; prior jsonb; through date; dated text[]:=array['orders','inventoryDocs','cashVouchers','cashEntries','ledger','debtAdjustments'];
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED' using errcode='42501'; end if;
  select * into member from public.mk_members where user_id=auth.uid() and active;
  if not found or member.role='report' or (member.scope<>'*' and member.scope<>p_scope) then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  if jsonb_typeof(p_ops)<>'array' or jsonb_array_length(p_ops)>5000 then raise exception 'INVALID_OPS'; end if;
  select revision,storage into current_revision,mode from public.mk_spaces where id=p_scope for update;
  if not found then raise exception 'UNKNOWN_SCOPE'; end if;
  if mode<>'rows' then raise exception 'Kho này chưa chuyển sang lưu theo dòng.'; end if;
  select * into old_request from public.mk_audit where request_id=p_request;
  if found then
    if old_request.actor<>auth.uid() or old_request.scope<>p_scope then raise exception 'FORBIDDEN' using errcode='42501'; end if;
    return old_request.revision;
  end if;
  if current_revision<>p_revision then raise exception 'REVISION_CONFLICT' using errcode='40001'; end if;
  through:=nullif(mk_private.space_value(p_scope,'periodClose')->>'through','')::date;
  -- Products first, so a merge relabel of an approved adjustment sees the merged product.
  for op in select value from jsonb_array_elements(p_ops) order by (value->>'c'='products') desc loop
    c:=op->>'c'; i:=op->>'i'; d:=op->'d';
    if coalesce(c,'')='' or coalesce(i,'')='' then raise exception 'INVALID_OP'; end if;
    if c='$' and d is not null and d<>'null'::jsonb and (jsonb_typeof(d)<>'object' or not d ? 'v') then raise exception 'INVALID_OP'; end if;
    if d='null'::jsonb then d:=null; end if;
    select r.data into prior from public.mk_rows r where r.scope=p_scope and r.coll=c and r.id=i and not r.deleted;
    if not found then prior:=null; end if;
    if c='inventoryDocs' then d:=mk_private.check_inventory_doc(p_scope,prior,d,member.role,auth.uid()); end if;
    -- Closed period: documents dated on or before the closing date are frozen, except the
    -- carried-balance documents and documents moved to / restored from the archive unchanged.
    if through is not null and c=any(dated) and d is distinct from prior
       and (coalesce(mk_private.row_date(d),'9999-12-31')<=through or coalesce(mk_private.row_date(prior),'9999-12-31')<=through)
       and not (coalesce(d,prior) ? 'periodCarry')
       and not exists (select 1 from public.mk_archive a where a.scope=p_scope and a.doc_id=i and a.data=coalesce(d,prior)) then
      raise exception 'Sổ đã chốt đến %: không tạo, sửa hoặc xoá chứng từ trong kỳ đã chốt.', to_char(through,'DD/MM/YYYY');
    end if;
    if d is null then
      update public.mk_rows set data=null,deleted=true,doc_date=null,seq=nextval('public.mk_rows_seq'),updated_by=auth.uid(),updated_at=now()
        where scope=p_scope and coll=c and id=i and not deleted;
    else
      insert into public.mk_rows(scope,coll,id,data,deleted,doc_date,seq,pos,updated_by)
        values(p_scope,c,i,d,false,mk_private.row_date(d),nextval('public.mk_rows_seq'),currval('public.mk_rows_seq'),auth.uid())
      on conflict (scope,coll,id) do update set data=excluded.data,deleted=false,doc_date=excluded.doc_date,seq=excluded.seq,
        pos=case when public.mk_rows.deleted then excluded.pos else public.mk_rows.pos end,updated_by=excluded.updated_by,updated_at=now();
    end if;
  end loop;
  update public.mk_spaces set revision=revision+1,updated_at=now() where id=p_scope returning revision into current_revision;
  insert into public.mk_audit(request_id,scope,actor,revision) values(p_request,p_scope,auth.uid(),current_revision);
  return current_revision;
end $$;

-- Rows changed after p_since (all live rows when p_since=0), oldest change first, at most
-- p_limit; with the warehouse revision read in the same statement. Writes of one warehouse
-- are serialized, so its change numbers become visible in order.
create or replace function mk_private.pull_rows(p_scope text, p_since bigint, p_limit int)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare member public.mk_members; result jsonb;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED' using errcode='42501'; end if;
  select * into member from public.mk_members where user_id=auth.uid() and active;
  if not found or (member.scope<>'*' and member.scope<>p_scope) then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  select jsonb_build_object(
    'revision',(select s.revision from public.mk_spaces s where s.id=p_scope),
    'storage',(select s.storage from public.mk_spaces s where s.id=p_scope),
    'rows',coalesce((select jsonb_agg(jsonb_build_array(x.coll,x.id,x.data,x.seq,x.pos) order by x.seq) from (
       select r.coll,r.id,r.data,r.seq,r.pos from public.mk_rows r
       where r.scope=p_scope and r.seq>p_since and (p_since>0 or not r.deleted)
       order by r.seq limit least(greatest(p_limit,1),5000)) x),'[]'::jsonb))
  into result;
  return result;
end $$;

-- One-time switch of a warehouse: explode the snapshot into rows (list order kept).
create or replace function mk_private.switch_to_rows(p_scope text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s public.mk_spaces; k text; v jsonb; e jsonb; n int:=0;
begin
  perform mk_private.require_admin();
  select * into s from public.mk_spaces where id=p_scope for update;
  if not found then raise exception 'UNKNOWN_SCOPE'; end if;
  if s.storage='rows' then return jsonb_build_object('status','already','rows',(select count(*) from public.mk_rows where scope=p_scope and not deleted)); end if;
  delete from public.mk_rows where scope=p_scope;
  for k,v in select key,value from jsonb_each(s.data) loop
    if jsonb_typeof(v)='array' and jsonb_array_length(v)>0 and not exists (
         select 1 from jsonb_array_elements(v) x where jsonb_typeof(x)<>'object' or coalesce(x->>'id','')='')
       and (select count(distinct x->>'id') from jsonb_array_elements(v) x)=jsonb_array_length(v) then
      for e in select value from jsonb_array_elements(v) with ordinality order by ordinality loop
        insert into public.mk_rows(scope,coll,id,data,doc_date,seq,pos,updated_by)
          values(p_scope,k,e->>'id',e,mk_private.row_date(e),nextval('public.mk_rows_seq'),currval('public.mk_rows_seq'),auth.uid());
        n:=n+1;
      end loop;
    else
      insert into public.mk_rows(scope,coll,id,data,doc_date,seq,pos,updated_by)
        values(p_scope,'$',k,jsonb_build_object('v',v),null,nextval('public.mk_rows_seq'),currval('public.mk_rows_seq'),auth.uid());
      n:=n+1;
    end if;
  end loop;
  update public.mk_spaces set storage='rows',revision=revision+1,updated_at=now() where id=p_scope;
  return jsonb_build_object('status','switched','rows',n);
end $$;

-- Snapshot saves are refused once a warehouse uses rows (an old app version still open).
create or replace function mk_private.commit_state(p_scope text,p_revision bigint,p_data jsonb,p_request uuid)
returns bigint language plpgsql security definer set search_path='' as $$
declare member public.mk_members; current_revision bigint; mode text; old_request public.mk_audit;
begin
 if auth.uid() is null then raise exception 'AUTH_REQUIRED' using errcode='42501'; end if;
 select * into member from public.mk_members where user_id=auth.uid() and active;
 if not found or member.role='report' or (member.scope<>'*' and member.scope<>p_scope) then raise exception 'FORBIDDEN' using errcode='42501'; end if;
 if jsonb_typeof(p_data)<>'object' or octet_length(p_data::text)>=16777216 then raise exception 'INVALID_STATE'; end if;
 select revision,storage into current_revision,mode from public.mk_spaces where id=p_scope for update;
 if not found then raise exception 'UNKNOWN_SCOPE'; end if;
 if mode='rows' then raise exception 'Ứng dụng đã được cập nhật. Hãy tải lại trang (Ctrl+F5) rồi làm lại.' using errcode='42501'; end if;
 select * into old_request from public.mk_audit where request_id=p_request;
 if found then
   if old_request.actor<>auth.uid() or old_request.scope<>p_scope then raise exception 'FORBIDDEN' using errcode='42501'; end if;
   return old_request.revision;
 end if;
 if current_revision<>p_revision then raise exception 'REVISION_CONFLICT' using errcode='40001'; end if;
 update public.mk_spaces set data=p_data,revision=revision+1,updated_at=now() where id=p_scope returning revision into current_revision;
 insert into public.mk_audit(request_id,scope,actor,revision) values(p_request,p_scope,auth.uid(),current_revision);
 return current_revision;
end $$;

-- Period close reads the current period from either storage.
create or replace function mk_private.period_begin(p_scope text, p_period uuid, p_through date, p_info jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare d record; current_period text; last_through date;
begin
  perform mk_private.require_admin();
  perform 1 from public.mk_spaces where id=p_scope for update;
  if not found then raise exception 'UNKNOWN_SCOPE'; end if;
  current_period:=mk_private.space_value(p_scope,'periodClose')->>'periodId';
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

create or replace function mk_private.period_finalize(p_scope text, p_period uuid, p_info jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.mk_periods; current_period text; k text; expected int; actual int; counts jsonb:='{}'::jsonb;
begin
  perform mk_private.require_admin();
  select * into p from public.mk_periods where id=p_period for update;
  if not found or p.scope<>p_scope then raise exception 'Kỳ chốt không hợp lệ.'; end if;
  if p.status='closed' then return jsonb_build_object('status','closed'); end if;
  if p.status<>'draft' then raise exception 'Kỳ chốt không hợp lệ.'; end if;
  current_period:=mk_private.space_value(p_scope,'periodClose')->>'periodId';
  if current_period is distinct from p_period::text then raise exception 'Dữ liệu kho chưa được lưu với kỳ chốt này.'; end if;
  for k,expected in select key,value::int from jsonb_each_text(coalesce(p.info->'counts','{}'::jsonb)) loop
    select count(*) into actual from public.mk_archive where period_id=p_period and kind=k;
    if actual<>expected then raise exception 'Lưu trữ thiếu chứng từ loại % (% / %).', k, actual, expected; end if;
    counts:=counts||jsonb_build_object(k,actual);
  end loop;
  update public.mk_periods set status='closed',closed_at=now(),info=info||(coalesce(p_info,'{}'::jsonb)-'counts') where id=p_period;
  return jsonb_build_object('status','closed','counts',counts);
end $$;

drop function if exists public.mk_period_reopen(text,uuid);
drop function if exists mk_private.period_reopen(text,uuid);
-- Reopening ("Mở khoá sổ") records who did it and why.
create or replace function mk_private.period_reopen(p_scope text, p_period uuid, p_reason text)
returns int language plpgsql security definer set search_path='' as $$
declare p public.mk_periods; current_period text; n int;
begin
  perform mk_private.require_admin();
  select * into p from public.mk_periods where id=p_period for update;
  if not found or p.scope<>p_scope or p.status<>'closed' then raise exception 'Kỳ chốt không hợp lệ.'; end if;
  if exists (select 1 from public.mk_periods where scope=p_scope and status in ('closed','draft') and through>p.through) then
    raise exception 'Chỉ mở lại được kỳ chốt gần nhất.';
  end if;
  current_period:=mk_private.space_value(p_scope,'periodClose')->>'periodId';
  if current_period=p_period::text then raise exception 'Dữ liệu kho chưa được khôi phục.'; end if;
  delete from public.mk_history where scope=p_scope and batch_id=p_period;
  delete from public.mk_archive where period_id=p_period;
  get diagnostics n = row_count;
  if coalesce(trim(p_reason),'')='' then raise exception 'Cần ghi lý do để mở khoá sổ.'; end if;
  update public.mk_periods set status='reopened',reopened_at=now(),info=info||jsonb_build_object('reopenReason',trim(p_reason),'reopenedBy',auth.uid()) where id=p_period;
  return n;
end $$;

do $$
declare f text;
begin
  foreach f in array array['apply_rows(text,bigint,jsonb,uuid)','pull_rows(text,bigint,int)','switch_to_rows(text)','period_reopen(text,uuid,text)'] loop
    execute format('revoke all on function mk_private.%s from public,anon', f);
    execute format('grant execute on function mk_private.%s to authenticated', f);
  end loop;
end $$;
create or replace function public.mk_apply_rows(p_scope text, p_revision bigint, p_ops jsonb, p_request uuid)
returns bigint language sql security invoker set search_path='' as $$ select mk_private.apply_rows(p_scope,p_revision,p_ops,p_request); $$;
create or replace function public.mk_pull_rows(p_scope text, p_since bigint default 0, p_limit int default 2000)
returns jsonb language sql stable security invoker set search_path='' as $$ select mk_private.pull_rows(p_scope,p_since,p_limit); $$;
create or replace function public.mk_period_reopen(p_scope text, p_period uuid, p_reason text default '')
returns int language sql security invoker set search_path='' as $$ select mk_private.period_reopen(p_scope,p_period,p_reason); $$;
create or replace function public.mk_switch_to_rows(p_scope text)
returns jsonb language sql security invoker set search_path='' as $$ select mk_private.switch_to_rows(p_scope); $$;
do $$
declare f text;
begin
  foreach f in array array['mk_apply_rows(text,bigint,jsonb,uuid)','mk_pull_rows(text,bigint,int)','mk_switch_to_rows(text)','mk_period_reopen(text,uuid,text)'] loop
    execute format('revoke all on function public.%s from public,anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
