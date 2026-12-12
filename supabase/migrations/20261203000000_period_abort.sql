-- Chốt sổ dở dang (lưu giữa chừng bị đứt): kho lưu trữ của kỳ nháp là bản duy nhất của các chứng từ đã
-- rời khỏi sổ. Trước đây bắt đầu một lần chốt mới sẽ XOÁ kỳ nháp cũ (mất chứng từ). Nay:
--  * period_begin từ chối khi còn kỳ nháp chưa khôi phục;
--  * period_abort chỉ xoá kỳ nháp SAU KHI app đã trả đủ chứng từ về sổ (khôi phục).
create or replace function mk_private.period_begin(p_scope text, p_period uuid, p_through date, p_info jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare d record; current_period text; last_through date;
begin
  perform mk_private.require_admin();
  perform 1 from public.mk_spaces where id=p_scope for update;
  if not found then raise exception 'UNKNOWN_SCOPE'; end if;
  current_period:=mk_private.space_value(p_scope,'periodClose')->>'periodId';
  for d in select id from public.mk_periods where scope=p_scope and status='draft' loop
    if d.id::text=current_period then
      update public.mk_periods set status='closed',closed_at=now() where id=d.id;
    else
      raise exception 'Còn một lần chốt sổ dở dang. Mở "Khoá sổ" và bấm "Khôi phục" trước khi chốt lại.' using errcode='P0001';
    end if;
  end loop;
  select max(through) into last_through from public.mk_periods where scope=p_scope and status='closed';
  if last_through is not null and p_through<=last_through then
    raise exception 'Kỳ đến % đã chốt. Chọn ngày sau ngày chốt gần nhất.', to_char(last_through,'DD/MM/YYYY');
  end if;
  insert into public.mk_periods(id,scope,through,status,info,created_by) values(p_period,p_scope,p_through,'draft',coalesce(p_info,'{}'::jsonb),auth.uid());
end $$;

create or replace function mk_private.period_abort(p_scope text, p_period uuid)
returns int language plpgsql security definer set search_path='' as $$
declare p public.mk_periods; current_period text; n int;
begin
  perform mk_private.require_admin();
  perform 1 from public.mk_spaces where id=p_scope for update;
  select * into p from public.mk_periods where id=p_period for update;
  if not found or p.scope<>p_scope or p.status<>'draft' then raise exception 'Kỳ chốt không hợp lệ.'; end if;
  current_period:=mk_private.space_value(p_scope,'periodClose')->>'periodId';
  if current_period=p_period::text then raise exception 'Sổ đã lưu theo kỳ này, hãy bấm "Hoàn tất" thay vì khôi phục.'; end if;
  delete from public.mk_history where scope=p_scope and batch_id=p_period;
  delete from public.mk_archive where period_id=p_period;
  get diagnostics n = row_count;
  delete from public.mk_periods where id=p_period;
  return n;
end $$;
revoke all on function mk_private.period_abort(text,uuid) from public,anon;
grant execute on function mk_private.period_abort(text,uuid) to authenticated;
create or replace function public.mk_period_abort(p_scope text, p_period uuid)
returns int language sql security invoker set search_path='' as $$ select mk_private.period_abort(p_scope,p_period); $$;
revoke all on function public.mk_period_abort(text,uuid) from public,anon;
grant execute on function public.mk_period_abort(text,uuid) to authenticated;

-- Chạy lại khi cần hoàn tác (chỉ dành cho chạy tay):
--   Hàm period_begin cũ nằm trong 20261117000000_row_storage.sql.
