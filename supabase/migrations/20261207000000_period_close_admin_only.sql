-- Chỉ admin (hoặc kế toán đang được toàn quyền) được đổi ngày khoá sổ.
-- Trước đây mk_apply_rows cho mọi thành viên được ghi sửa dòng '$'/'periodClose', nên gọi API
-- trực tiếp có thể lùi / xoá ngày khoá rồi sửa chứng từ trong kỳ đã khoá. Trigger này chặn ở
-- bảng mk_rows nên áp dụng cho mọi đường ghi (apply_rows, switch_to_rows…). Việc của máy chủ
-- không có người dùng (service role, migration) vẫn được phép.
begin;

create or replace function mk_private.guard_period_close()
returns trigger language plpgsql security definer set search_path='' as $$
declare m public.mk_members;
begin
  if tg_op='UPDATE' and new.data is not distinct from old.data and new.deleted=old.deleted then return new; end if;
  if auth.uid() is null then return coalesce(new,old); end if;
  select * into m from public.mk_members where user_id=auth.uid() and active;
  if found and mk_private.admin_rights(m.role,m.full_access,m.full_until) then return coalesce(new,old); end if;
  raise exception 'Chỉ admin được chốt hoặc mở lại sổ.' using errcode='42501';
end $$;
revoke all on function mk_private.guard_period_close() from public, anon, authenticated;

drop trigger if exists mk_rows_period_close_guard on public.mk_rows;
create trigger mk_rows_period_close_guard before insert or update on public.mk_rows
  for each row when (new.coll='$' and new.id='periodClose') execute function mk_private.guard_period_close();
drop trigger if exists mk_rows_period_close_guard_del on public.mk_rows;
create trigger mk_rows_period_close_guard_del before delete on public.mk_rows
  for each row when (old.coll='$' and old.id='periodClose') execute function mk_private.guard_period_close();

commit;
