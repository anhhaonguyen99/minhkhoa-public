-- Sổ nhật ký: chỉ admin (và kế toán đang được admin cho toàn quyền) được xem.
-- Việc ghi nhật ký không đổi (mk_apply_rows ghi bằng quyền máy chủ).
begin;
drop policy if exists activity_read on public.mk_activity;
create policy activity_read on public.mk_activity for select to authenticated using(exists(
  select 1 from public.mk_members m where m.user_id=(select auth.uid()) and m.active
    and mk_private.admin_rights(m.role,m.full_access,m.full_until)));
commit;
