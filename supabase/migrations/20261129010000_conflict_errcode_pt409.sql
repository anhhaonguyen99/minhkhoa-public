-- PostgREST tự chạy lại giao dịch lỗi 40001 (serialization_failure) không giới hạn: lệnh lưu bị từ chối
-- thành vòng lặp trong máy chủ (sự cố 29/11/2026, ~1.700 lệnh / giây, hết kết nối kho giấy từ 9:20 đến 10:53).
-- Báo xung đột bằng PT409 (HTTP 409, không chạy lại). App đổi PT409 về code '40001' (space-store.js conflictCode).
-- Đã áp dụng cả 2 dự án.
do $$
declare f text; d text;
begin
  foreach f in array array['mk_private.apply_rows(text,bigint,jsonb,uuid)','mk_private.commit_state'] loop
    select pg_get_functiondef(p.oid) into d from pg_proc p
      where p.oid = case when f like '%(%' then f::regprocedure::oid else f::regproc::oid end;
    d := replace(d, 'errcode=''40001''', 'errcode=''PT409''');
    d := replace(d, 'errcode = ''40001''', 'errcode = ''PT409''');
    execute d;
  end loop;
end $$;
