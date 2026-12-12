-- Postgres tự dọn bảng khi số dòng "chết" vượt 50 + 20% số dòng. Mỗi lần lưu cập nhật dòng cũ (không
-- cập nhật tại chỗ được vì cột seq đổi và có chỉ mục), nên mk_rows (~114.000 dòng ở Kho giấy) phải chờ
-- ~23.000 dòng chết: lần dọn cuối 17/11, có lúc 17.600 dòng chết (13%) và một lệnh đọc nhẹ mất ~1 s.
-- Đặt ngưỡng 2% + 500 dòng (≈ 2.800 dòng ở Kho giấy): dọn vài lần mỗi ngày, mỗi lần rất nhỏ.
-- Đảo lại: alter table public.mk_rows reset (autovacuum_vacuum_scale_factor, autovacuum_vacuum_threshold,
--          autovacuum_analyze_scale_factor, autovacuum_analyze_threshold);
alter table public.mk_rows set (
  autovacuum_vacuum_scale_factor=0.02,
  autovacuum_vacuum_threshold=500,
  autovacuum_analyze_scale_factor=0.02,
  autovacuum_analyze_threshold=500
);
