-- Enforce adjustment approvals at the database boundary for both projects.
-- Installed on mk_spaces; no records are changed by installing this trigger.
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
 -- Protected documents cannot be deleted, renamed to another reason, or altered after approval.
 for prior in select value from jsonb_array_elements(coalesce(old.data->'inventoryDocs','[]'::jsonb)) loop
   if prior->>'reason'='Cân đối tồn kho' and prior->>'status' in ('pending','approved') then
     item:=new_map->(prior->>'id');
     if item is null or item->>'reason' is distinct from 'Cân đối tồn kho' then raise exception 'Không được xóa hoặc đổi lý do phiếu cân đối.'; end if;
     if prior->>'status'='approved' and item is distinct from prior then raise exception 'Phiếu cân đối đã duyệt được khóa sửa.'; end if;
   end if;
 end loop;
 for item,i in select value,(ordinality-1)::integer from jsonb_array_elements(docs) with ordinality loop
   prior:=old_map->(item->>'id');
   if item is not distinct from prior then continue; end if;
   if item->>'reason'='Cân đối tồn kho' then
     if item->>'status'='approved' then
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
drop trigger if exists mk_guard_adjustment on public.mk_spaces;
create trigger mk_guard_adjustment before update of data on public.mk_spaces for each row execute function mk_private.guard_adjustment();
