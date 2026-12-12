-- Cầu nối "Kho khác" cho chương trình sản xuất bên ngoài (Tiến Xuân), chỉ có ở dự án operations.
-- Trước đây được tạo trực tiếp trên máy chủ, không có trong repo; migration này ghi lại định nghĩa
-- (không đụng vào khoá và dữ liệu đang có) và gia cố:
--   * khoá sai bị đếm theo IP: 10 lần sai trong 15 phút thì IP đó bị chặn 15 phút;
--   * mk_bridge_khac_mark chỉ nhận mã phiếu nhập có thật của Kho khác và JSON nhỏ (≤ 2 KB).
-- Gọi đúng khoá thì không có gì thay đổi. Gọi sai khoá: receipts trả {"error":"forbidden"} (không
-- còn báo lỗi HTTP, vì báo lỗi sẽ huỷ luôn việc ghi lại lần sai), mark bỏ qua không ghi.
begin;

create schema if not exists bridge;
revoke all on schema bridge from public, anon, authenticated;

create table if not exists bridge.keys (
  name text primary key,
  key_hash text not null,            -- sha256 hex của khoá (khoá ≥ 24 ký tự, chỉ bên dùng giữ)
  created_at timestamptz not null default now()
);
create table if not exists bridge.pulls (
  doc_id text primary key,           -- id phiếu nhập (inventoryDocs) của Kho khác đã được lấy
  info jsonb not null default '{}'::jsonb,
  pulled_at timestamptz not null default now()
);
create table if not exists bridge.fails (
  id bigserial primary key,
  ip text not null,
  at timestamptz not null default now()
);
create index if not exists bridge_fails_ip_at on bridge.fails(ip, at);
alter table bridge.keys enable row level security;
alter table bridge.pulls enable row level security;
alter table bridge.fails enable row level security;
revoke all on bridge.keys, bridge.pulls, bridge.fails from public, anon, authenticated;

-- Giữ cho tương thích: báo lỗi khi khoá sai.
create or replace function bridge.check_key(p_key text)
returns void language plpgsql security definer set search_path to 'bridge', 'extensions', 'pg_temp' as $$
begin
  if p_key is null or length(p_key) < 24 or not exists (select 1 from bridge.keys k where k.key_hash = encode(extensions.digest(p_key, 'sha256'), 'hex')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end $$;

-- IP người gọi (do API Supabase chuyển tiếp).
create or replace function bridge.caller_ip()
returns text language sql stable set search_path to 'pg_temp' as $$
  select coalesce(nullif(trim(split_part(coalesce(current_setting('request.headers', true)::json->>'x-forwarded-for',''), ',', 1)), ''),
                  nullif(current_setting('request.headers', true)::json->>'cf-connecting-ip', ''), 'unknown');
$$;

-- true khi khoá đúng và IP chưa bị chặn; khoá sai thì ghi lại một lần sai (không báo lỗi).
create or replace function bridge.key_ok(p_key text)
returns boolean language plpgsql security definer set search_path to 'bridge', 'extensions', 'pg_temp' as $$
declare v_ip text := bridge.caller_ip();
begin
  if (select count(*) from bridge.fails f where f.ip = v_ip and f.at > now() - interval '15 minutes') < 10
     and p_key is not null and length(p_key) >= 24
     and exists (select 1 from bridge.keys k where k.key_hash = encode(extensions.digest(p_key, 'sha256'), 'hex')) then
    return true;
  end if;
  -- Ghi lần sai; gọi qua GET (giao dịch chỉ đọc) thì bỏ qua việc ghi chứ không báo lỗi.
  begin
    delete from bridge.fails where at < now() - interval '1 day';
    insert into bridge.fails(ip) values (v_ip);
  exception when read_only_sql_transaction then null;
  end;
  return false;
end $$;
revoke all on function bridge.check_key(text), bridge.caller_ip(), bridge.key_ok(text) from public, anon, authenticated;

create or replace function public.mk_bridge_khac_receipts(p_key text, p_from date, p_to date)
returns jsonb language plpgsql security definer set search_path to 'public', 'bridge', 'extensions', 'pg_temp' as $$
begin
  if not bridge.key_ok(p_key) then return jsonb_build_object('error', 'forbidden'); end if;
  return jsonb_build_object(
    'docs', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'deleted', r.deleted, 'updated_at', r.updated_at, 'doc', r.data) order by r.doc_date desc, r.id)
      from mk_rows r where r.scope = 'khac' and r.coll = 'inventoryDocs' and r.data->>'type' = 'receipt'
       and r.doc_date between coalesce(p_from, date '2000-01-01') and coalesce(p_to, date '2100-01-01')), '[]'::jsonb),
    'products', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'code', p.data->>'code', 'name', p.data->>'name', 'unit', p.data->>'unit',
       'service', coalesce(p.data->>'kind' = 'service' or p.data->>'trackStock' = 'false', false), 'deleted', p.deleted))
      from mk_rows p where p.scope = 'khac' and p.coll = 'products'), '[]'::jsonb),
    'pulls', coalesce((select jsonb_object_agg(doc_id, info || jsonb_build_object('at', pulled_at)) from bridge.pulls), '{}'::jsonb));
end $$;

create or replace function public.mk_bridge_khac_mark(p_key text, p_doc text, p_info jsonb)
returns void language plpgsql security definer set search_path to 'public', 'bridge', 'extensions', 'pg_temp' as $$
begin
  if not bridge.key_ok(p_key) then return; end if;
  if p_doc is null or length(p_doc) > 200
     or not exists (select 1 from mk_rows r where r.scope = 'khac' and r.coll = 'inventoryDocs' and r.id = p_doc) then
    raise exception 'unknown document' using errcode = '22023';
  end if;
  if p_info is null then delete from bridge.pulls where doc_id = p_doc; return; end if;
  if jsonb_typeof(p_info) <> 'object' or octet_length(p_info::text) > 2048 then
    raise exception 'invalid info' using errcode = '22023';
  end if;
  insert into bridge.pulls (doc_id, info, pulled_at) values (p_doc, p_info, now())
    on conflict (doc_id) do update set info = excluded.info, pulled_at = now();
end $$;

-- Bên ngoài gọi bằng khoá publishable (vai anon), không đăng nhập.
revoke all on function public.mk_bridge_khac_receipts(text, date, date), public.mk_bridge_khac_mark(text, text, jsonb) from public;
grant execute on function public.mk_bridge_khac_receipts(text, date, date), public.mk_bridge_khac_mark(text, text, jsonb) to anon, authenticated, service_role;

commit;
