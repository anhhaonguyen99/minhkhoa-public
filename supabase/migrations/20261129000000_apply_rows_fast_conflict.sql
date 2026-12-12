-- Sự cố 29/11/2026: một trang app kẹt gửi ~1.500 lệnh lưu / giây với revision cũ. Mỗi lệnh khoá dòng
-- mk_spaces (select … for update) rồi mới báo REVISION_CONFLICT, nên 10 kết nối của PostgREST luôn bận
-- và mọi lệnh tải (mk_pull_rows) bị 504. Sửa: kiểm tra revision TRƯỚC khi khoá (đọc thường, rất nhanh);
-- lệnh đã lưu rồi (request_id có trong mk_audit) vẫn đi đường cũ để trả lại revision cũ.
-- Lỗi ghi kèm DETAIL = user id + session id để tìm ra máy đang gửi dồn dập.
-- Phần còn lại giữ nguyên như bản đang chạy.
create or replace function mk_private.apply_rows(p_scope text, p_revision bigint, p_ops jsonb, p_request uuid)
 returns bigint
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare member public.mk_members; current_revision bigint; mode text; old_request public.mk_audit;
  op jsonb; c text; i text; d jsonb; prior jsonb; through date; dated text[]:=array['orders','inventoryDocs','cashVouchers','cashEntries','ledger','debtAdjustments'];
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED' using errcode='42501'; end if;
  -- Kiểm tra nhanh, không khoá.
  select s.revision into current_revision from public.mk_spaces s where s.id=p_scope;
  if found and current_revision<>p_revision
     and not exists (select 1 from public.mk_audit a where a.request_id=p_request) then
    raise exception 'REVISION_CONFLICT' using errcode='40001',
      detail=auth.uid()::text||' '||coalesce(auth.jwt()->>'session_id','')||' rev='||p_revision||' ops='||jsonb_array_length(p_ops)||' first='||left(coalesce((p_ops->0)->>'c','')||'/'||coalesce((p_ops->0)->>'i',''),80)||' req='||p_request;
  end if;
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
  for op in select value from jsonb_array_elements(p_ops) order by (value->>'c'='products') desc loop
    c:=op->>'c'; i:=op->>'i'; d:=op->'d';
    if c='~log' then perform mk_private.log_activity(p_scope,member,p_request,d); continue; end if;
    if coalesce(c,'')='' or coalesce(i,'')='' then raise exception 'INVALID_OP'; end if;
    if c='$' and d is not null and d<>'null'::jsonb and (jsonb_typeof(d)<>'object' or not d ? 'v') then raise exception 'INVALID_OP'; end if;
    if d='null'::jsonb then d:=null; end if;
    select r.data into prior from public.mk_rows r where r.scope=p_scope and r.coll=c and r.id=i and not r.deleted;
    if not found then prior:=null; end if;
    if c='inventoryDocs' then d:=mk_private.check_inventory_doc(p_scope,prior,d,case when mk_private.admin_rights(member.role,member.full_access,member.full_until) then 'admin' else member.role end,auth.uid()); end if;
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
  update public.mk_activity set revision=current_revision where request_id=p_request;
  return current_revision;
end $function$;
