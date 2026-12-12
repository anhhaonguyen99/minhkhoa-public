-- Doanh thu và số lượng bán theo ngày của một kho, tính ngay trên máy chủ (trang Tổng quan gọn):
-- app chỉ nhận vài chục dòng tổng thay vì tải toàn bộ dữ liệu kho.
-- Mỗi ngày: một dòng doanh thu (unit null) và mỗi đơn vị tính một dòng số lượng (revenue null).
-- Lấy hoá đơn chưa huỷ ở mk_rows và ở mk_archive (kỳ đã chốt sổ). Bỏ dòng hàng không theo dõi tồn
-- (dịch vụ, PALLET…) khỏi số lượng. Chỉ thành viên của kho (hoặc scope '*') được gọi. Chỉ đọc.
create or replace function public.mk_sales_series(p_scope text, p_from date, p_to date)
returns table(day date, revenue numeric, unit text, qty numeric)
language plpgsql stable security definer set search_path='' as $$
begin
  if not exists (select 1 from public.mk_members m where m.user_id=auth.uid() and m.active and (m.scope='*' or m.scope=p_scope)) then
    raise exception 'FORBIDDEN' using errcode='42501';
  end if;
  if p_to < p_from or p_to - p_from > 800 then raise exception 'Khoảng ngày không hợp lệ'; end if;
  return query
  with prod as (
    select r.id, coalesce(nullif(lower(trim(r.data->>'unit')),''),'đv') as u
    from public.mk_rows r where r.scope=p_scope and r.coll='products' and not r.deleted and coalesce(r.data->>'trackStock','')<>'false'
  ), docs as (
    select r.doc_date as d, r.data from public.mk_rows r
    where r.scope=p_scope and r.coll='orders' and not r.deleted and r.doc_date between p_from and p_to
    union all
    select a.doc_date, a.data from public.mk_archive a join public.mk_periods pe on pe.id=a.period_id and pe.status='closed'
    where a.scope=p_scope and a.kind='order' and a.doc_date between p_from and p_to
  ), live as (
    select x.d, x.data from docs x where coalesce(x.data->>'status','')<>'cancelled'
  )
  select l.d, sum(coalesce(nullif(l.data->>'total','')::numeric,0)), null::text, null::numeric from live l group by l.d
  union all
  select l.d, null::numeric, p.u, sum(coalesce(nullif(ln->>'qty','')::numeric,0))
  from live l cross join lateral jsonb_array_elements(case when jsonb_typeof(l.data->'lines')='array' then l.data->'lines' else '[]'::jsonb end) ln
  join prod p on p.id=ln->>'productId'
  group by l.d, p.u;
end $$;
revoke all on function public.mk_sales_series(text,date,date) from public, anon;
grant execute on function public.mk_sales_series(text,date,date) to authenticated;
