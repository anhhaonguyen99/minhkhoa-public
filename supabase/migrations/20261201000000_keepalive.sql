-- Giữ dự án hoạt động (gói miễn phí Supabase tạm dừng dự án nếu 7 ngày có quá ít truy vấn).
-- Cron Trigger của Cloudflare Worker (build-worker.mjs) gọi hàm này 2 lần mỗi ngày bằng publishable
-- key (vai trò anon). Hàm chạy một truy vấn thật vào mk_spaces nhưng chỉ trả về giờ máy chủ:
-- không lộ dữ liệu nào.
create or replace function public.mk_keepalive()
returns timestamptz language sql stable security definer set search_path='' as $$
  select coalesce((select now() from public.mk_spaces limit 1), now());
$$;
revoke all on function public.mk_keepalive() from public;
grant execute on function public.mk_keepalive() to anon, authenticated;
