-- Tổng phải thu khách của một sổ, chia theo kho (trang Tổng quan gọn). Cách tính như công nợ tổng hợp
-- (debt-consolidated.js): nợ đầu kỳ của khách + các bút toán công nợ (ledger) của khách có trong sổ.
-- Kho hàng: tất cả vào kho đó. Sổ chung (soquy): mỗi bút toán vào kho ghi trên chứng từ (saleSpace / kho),
-- không ghi thì kho giấy; nợ đầu kỳ nhập tay ở sổ chung vào kho giấy. Chỉ thành viên của sổ được gọi. Chỉ đọc.
create or replace function public.mk_receivable(p_scope text)
returns table(kho text, amount numeric)
language plpgsql stable security definer set search_path='' as $$
begin
  if not exists (select 1 from public.mk_members m where m.user_id=auth.uid() and m.active and (m.scope='*' or m.scope=p_scope)) then
    raise exception 'FORBIDDEN' using errcode='42501';
  end if;
  return query
  with cust as (
    select r.id, coalesce(nullif(r.data->>'openingDebt','')::numeric,0) as od from public.mk_rows r where r.scope=p_scope and r.coll='customers' and not r.deleted
  ), led as (
    select l.data->>'orderId' as doc, coalesce(nullif(l.data->>'amount','')::numeric,0) as a
    from public.mk_rows l join cust c on c.id=l.data->>'customerId'
    where l.scope=p_scope and l.coll='ledger' and not l.deleted
  ), tagged as (
    select case when p_scope<>'soquy' then p_scope
      else coalesce((select case when d.data->>'saleSpace' in ('giay','nep','khac') then d.data->>'saleSpace' when d.data->>'kho' in ('giay','nep','khac') then d.data->>'kho' end
        from public.mk_rows d where d.scope=p_scope and d.id=led.doc and d.coll in ('orders','inventoryDocs','cashVouchers','debtAdjustments','supplierEntries') and not d.deleted limit 1),'giay') end as k, a
    from led
    union all
    select case when p_scope<>'soquy' then p_scope else 'giay' end, od from cust
  )
  select t.k, sum(t.a) from tagged t group by t.k;
end $$;
revoke all on function public.mk_receivable(text) from public, anon;
grant execute on function public.mk_receivable(text) to authenticated;
