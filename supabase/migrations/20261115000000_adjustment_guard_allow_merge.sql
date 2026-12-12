-- Product merge moves document lines to the kept product. Approved stock
-- adjustments stay locked, except for that relabel: each line may only change
-- productId to a product whose mergedIds contains the old id (and its opening
-- pallet code to the kept <CODE>-TONDAU). Everything else must stay identical.
create or replace function mk_private.is_merge_relabel(prior jsonb, item jsonb, products jsonb)
returns boolean language plpgsql immutable set search_path='' as $$
declare a jsonb; b jsonb; i integer; n integer;
begin
 if (item-'lines') is distinct from (prior-'lines') then return false; end if;
 n:=jsonb_array_length(coalesce(prior->'lines','[]'::jsonb));
 if n<>jsonb_array_length(coalesce(item->'lines','[]'::jsonb)) then return false; end if;
 for i in 0..n-1 loop
   a:=prior->'lines'->i; b:=item->'lines'->i;
   if (b-'productId'-'palletCode') is distinct from (a-'productId'-'palletCode') then return false; end if;
   if b->>'productId' is distinct from a->>'productId' and not exists(
     select 1 from jsonb_array_elements(coalesce(products,'[]'::jsonb)) p
     where p->>'id'=b->>'productId' and coalesce(p->'mergedIds','[]'::jsonb) ? (a->>'productId')) then return false; end if;
   if b->>'palletCode' is distinct from a->>'palletCode' and coalesce(b->>'palletCode','') not like '%-TONDAU' then return false; end if;
 end loop;
 return true;
end $$;
revoke all on function mk_private.is_merge_relabel(jsonb,jsonb,jsonb) from public,anon,authenticated;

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
     if prior->>'status'='approved' and item is distinct from prior and not mk_private.is_merge_relabel(prior,item,new.data->'products') then raise exception 'Phiếu cân đối đã duyệt được khóa sửa.'; end if;
   end if;
 end loop;
 for item,i in select value,(ordinality-1)::integer from jsonb_array_elements(docs) with ordinality loop
   prior:=old_map->(item->>'id');
   if item is not distinct from prior then continue; end if;
   if item->>'reason'='Cân đối tồn kho' then
     if item->>'status'='approved' then
       if prior->>'status'='approved' and mk_private.is_merge_relabel(prior,item,new.data->'products') then continue; end if;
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
