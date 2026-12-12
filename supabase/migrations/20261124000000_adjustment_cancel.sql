-- Huỷ / xoá phiếu cân đối tồn kho đang chờ duyệt (thống nhất Huỷ / Xoá cho mọi chứng từ).
--  - Phiếu chờ duyệt: được chuyển sang trạng thái "cancelled" (giữ phiếu, số phiếu, nội dung;
--    chỉ thêm lý do / người / giờ huỷ). Admin được xoá hẳn.
--  - Phiếu đã huỷ: không sửa được nữa; được xoá (admin, phía app kiểm tra) hoặc chuyển vào Sổ đã chốt.
--  - Phiếu đã duyệt: vẫn khoá như trước (lập phiếu cân đối mới để điều chỉnh).
-- Áp dụng cho cả 2 dự án Supabase.
create or replace function mk_private.check_inventory_doc(p_scope text, prior jsonb, item jsonb, actor_role text, actor uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare products jsonb;
begin
  if item is not distinct from prior then return item; end if;
  if prior->>'reason'='Cân đối tồn kho' and prior->>'status'='pending' then
    if item is null and actor_role='admin' then return null; end if;
    if item->>'status'='cancelled' and (item-'status'-'cancelReason'-'cancelledAt'-'cancelledBy'-'editedAt') is not distinct from (prior-'status'-'editedAt') then return item; end if;
  end if;
  if prior->>'reason'='Cân đối tồn kho' and prior->>'status'='cancelled' then
    if item is null then return null; end if;
    raise exception 'Phiếu cân đối đã huỷ không sửa được.';
  end if;
  if prior is null and item->>'reason'='Cân đối tồn kho' and item->>'status'='cancelled' then
    if exists (select 1 from public.mk_archive a where a.scope=p_scope and a.kind='inventory' and a.doc_id=item->>'id' and a.data=item) then return item; end if;
    raise exception 'Phiếu cân đối phải chờ admin duyệt.' using errcode='42501';
  end if;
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
