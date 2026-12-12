-- Tải lần đầu song song. Trước đây máy mới tải cả kho bằng mk_pull_rows từng trang 5.000 dòng
-- nối tiếp nhau (Kho giấy ~23 trang, 22–25 s ngày 29/11/2026). Giờ app:
--   1. mk_pull_bounds: seq nhỏ / lớn nhất của kho (đọc thẳng từ chỉ mục) và các mốc chia đều khoảng
--      seq thành đoạn ≥ p_chunk seq, tối đa 32 đoạn (đếm chính xác bằng hàm cửa sổ mất ~4 s trên máy chủ gói miễn phí);
--   2. mk_pull_range: tải đoạn (p_after, p_through], tối đa 5.000 dòng mỗi lần — đoạn nhiều dòng hơn
--      thì app tải tiếp từ seq cuối cùng; vài đoạn chạy song song;
--   3. mk_pull_rows từ seq lớn nhất như cũ để lấy phần vừa đổi trong lúc tải và revision.
-- Dòng bị sửa trong lúc tải có seq mới > mốc lớn nhất nên được lấy ở bước 3. Chỉ thêm hàm mới,
-- không đổi hàm cũ: app bản trước vẫn chạy như cũ. Quyền đọc giống hệt mk_pull_rows.

create or replace function mk_private.pull_bounds(p_scope text, p_chunk int)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare member public.mk_members; result jsonb; chunk int:=least(greatest(coalesce(p_chunk,5000),500),20000); lo bigint; hi bigint;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED' using errcode='42501'; end if;
  select * into member from public.mk_members where user_id=auth.uid() and active;
  if not found or (member.scope<>'*' and member.scope<>p_scope) then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  select coalesce(min(r.seq),0),coalesce(max(r.seq),0) into lo,hi from public.mk_rows r where r.scope=p_scope;
  select jsonb_build_object(
    'revision',(select s.revision from public.mk_spaces s where s.id=p_scope),
    'storage',(select s.storage from public.mk_spaces s where s.id=p_scope),
    'max_seq',hi,
    'bounds',coalesce((select jsonb_agg(g order by g) from generate_series(lo-1+greatest(chunk,ceil((hi-lo+1)/32.0)::int),hi-1,greatest(chunk,ceil((hi-lo+1)/32.0)::int)) g),'[]'::jsonb))
  into result;
  return result;
end $$;

create or replace function mk_private.pull_range(p_scope text, p_after bigint, p_through bigint)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare member public.mk_members; result jsonb;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED' using errcode='42501'; end if;
  select * into member from public.mk_members where user_id=auth.uid() and active;
  if not found or (member.scope<>'*' and member.scope<>p_scope) then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  select jsonb_build_object('rows',coalesce((select jsonb_agg(jsonb_build_array(x.coll,x.id,x.data,x.seq,x.pos) order by x.seq) from (
       select r.coll,r.id,r.data,r.seq,r.pos from public.mk_rows r
       where r.scope=p_scope and r.seq>p_after and r.seq<=p_through and not r.deleted
       order by r.seq limit 5000) x),'[]'::jsonb))
  into result;
  return result;
end $$;

revoke all on function mk_private.pull_bounds(text,int) from public,anon;
revoke all on function mk_private.pull_range(text,bigint,bigint) from public,anon;
grant execute on function mk_private.pull_bounds(text,int) to authenticated;
grant execute on function mk_private.pull_range(text,bigint,bigint) to authenticated;

create or replace function public.mk_pull_bounds(p_scope text, p_chunk int default 5000)
returns jsonb language sql stable security invoker set search_path='' as $$ select mk_private.pull_bounds(p_scope,p_chunk); $$;
create or replace function public.mk_pull_range(p_scope text, p_after bigint, p_through bigint)
returns jsonb language sql stable security invoker set search_path='' as $$ select mk_private.pull_range(p_scope,p_after,p_through); $$;
revoke all on function public.mk_pull_bounds(text,int) from public,anon;
revoke all on function public.mk_pull_range(text,bigint,bigint) from public,anon;
grant execute on function public.mk_pull_bounds(text,int) to authenticated;
grant execute on function public.mk_pull_range(text,bigint,bigint) to authenticated;
