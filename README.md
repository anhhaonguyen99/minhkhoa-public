# Minh Khoa – Quản lý kho

App web tĩnh (HTML/CSS/JS thuần, không có bước build) chạy trên Cloudflare Workers Static Assets,
dữ liệu lưu trên 2 project Supabase.

## Cấu trúc
- `cloudflare/public/` – toàn bộ frontend, chạy tại https://minh-khoa-quan-ly.monhpb1999.workers.dev
  - `index.html` → `boot.js` → `app.js` (nạp các module còn lại)
  - `cloud-config.js` – URL + publishable key của 2 project Supabase
  - `vendor/` – supabase-js, thư viện xuất ảnh hóa đơn
- `cloudflare/wrangler.jsonc` – cấu hình deploy (dựng lại từ bản đang chạy)
- `supabase/migrations/` – schema: `mk_spaces`, `mk_members`, `mk_audit`, hàm `mk_save_state`, trigger duyệt phiếu cân đối
- `supabase/functions/minh-khoa-accounts/` – Edge Function quản lý tài khoản
- `supabase/migrations/20261114000000_mk_history.sql` – bảng lịch sử hoá đơn cũ (KiotViet) + hàm nhập/xoá (chỉ admin)
- `cloudflare/public/kiot-import.js` – đọc file chi tiết hoá đơn (nhận cột theo tên: mẫu T1, T2 và sổ chi tiết bán hàng)
- `cloudflare/public/history-ui.js` – màn nhập chứng từ cũ (chỉ lưu lịch sử hoặc ghi sổ từ một ngày), duyệt khách/mã mới, kết quả và xem lịch sử
- `cloudflare/public/product-merge.js` – gộp 2 mã hàng (giữ 1 mã hoặc tạo mã mới); chứng từ, giá cũ, lịch sử chuyển sang mã giữ lại
- `cloudflare/public/cash-cancel.js` – Huỷ phiếu thu/chi (kế toán, admin: huỷ ghi sổ, giữ số phiếu, trạng thái "Đã huỷ") và Xoá (chỉ admin: xoá hẳn, số phiếu không cấp lại); bản sao + lý do ở `deletedDocs`
- `cloudflare/public/money-field.js` – ô nhập tiền `data-money` tự thêm dấu chấm nghìn/triệu/tỉ khi gõ; đọc bằng `parseMoney`
- `cloudflare/public/common-cash.js` – **Sổ quỹ chung của cả xưởng**: quỹ tiền mặt / tài khoản ngân hàng chỉ ở kho Sổ quỹ (`soquy`); lập / sửa phiếu thu chi, số dư đầu, tài khoản ngân hàng ở trang Sổ quỹ; tiền thu trên hoá đơn của kho hàng ghi thành phiếu thu `rc-<id hoá đơn>` ở sổ chung ngay sau khi lưu hoá đơn (chưa ghi được thì nhớ trên máy, ghi lại lần mở app sau)
- `cloudflare/public/doc-cancel.js` – **Huỷ / Xoá thống nhất mọi chứng từ** (hoá đơn, phiếu kho, phiếu trả, công nợ khách, phiếu NCC): Huỷ (kế toán, admin) giữ phiếu và số, trạng thái `cancelled`, gỡ tồn kho / công nợ / tiền; Xoá hẳn chỉ admin (bản sao ở `deletedDocs`). Không huỷ được: kỳ đã chốt, phiếu chuyển kỳ, cân đối đã duyệt, hoá đơn còn phiếu trả, phiếu nhập mà hàng đã bán (tồn âm). Migration 20261124000000 (cả 2 dự án): cho huỷ / xoá phiếu cân đối chờ duyệt
- `cloudflare/public/kho-tag.js` – **kho "Sổ quỹ" ẩn**: chứng từ vẫn lưu ở sổ chung (`soquy`) nhưng mang nhãn kho (`kho`, chọn "Ghi cho kho" khi lập / sửa; phiếu thu trên hoá đơn theo `saleSpace`; phiếu cũ = Kho giấy). Công nợ khách / NCC, Sổ quỹ, báo cáo theo kho chia phiếu sổ chung vào kho đó; ô chọn kho trên cùng không còn "Sổ quỹ"
- `cloudflare/public/cash-lines.js` – mẫu **＋ Phiếu thu / ＋ Phiếu chi** ở Sổ quỹ (giống KiotViet: Mã phiếu, Thời gian, Loại thu/chi, Người nộp/nhận, Giá trị, Quỹ, Ghi chú, Ghi cho kho), nhiều phiếu một lần. Loại thu: Thu của khách / Thu nhập khác / Thu chuyển tiền từ quỹ khác; loại chi: Chi trả NCC / Chi phí khác / Chi chuyển tiền sang quỹ khác. Chuyển quỹ tự tạo phiếu đối ứng ở quỹ kia (`pairId`, huỷ / xoá / sửa đi cùng nhau).
- `cloudflare/public/kv-cash-import.js` – **Nhập từ KiotViet** (file Sổ quỹ xuất từ KiotViet): giữ mã phiếu KiotViet, chọn quỹ theo đầu mã (TNH → ngân hàng, TTM → tiền mặt), khớp người nộp với khách (bỏ chữ NẸP / VÁN đầu tên), chọn kho, bỏ qua phiếu đã có và phiếu nghi trùng (cùng khách, ngày, số tiền). Sau khi nhập, quỹ nhận đầu mã (`receiptPrefix` / `paymentPrefix`) để phiếu mới lấy số tiếp theo (TNH001242, TNHHD… cho tiền thu trên hoá đơn); sửa đầu mã ở Quỹ & tài khoản.
- `cloudflare/public/cash-voucher-form.js` – mẫu **phiếu thu / chi tiền mặt / ngân hàng** (bấm ＋ Phiếu thu ▾ / ＋ Phiếu chi ▾ chọn mẫu; cũng là mẫu sửa phiếu ở sổ chung), bố cục như KiotViet: Mã phiếu, Thời gian, Loại, Người thu/chi, Đối tượng, Tên người nộp/nhận (Tạo mới), Phương thức + Tài khoản (ngân hàng), Số tiền, Ghi cho kho, Ghi chú, ☑ Hạch toán vào KQKD (`inResult`: tính vào Thu nhập khác / Chi phí ở Báo cáo; chỉ cho Thu nhập khác / Chi phí khác / loại tự tạo). Lưu & In: phiếu A5.
- `cloudflare/public/date-field.js` – mọi ô ngày (`date`, `datetime-local`, `month`) hiện dd/mm/yyyy (dd/mm/yyyy hh:mm, mm/yyyy) dù máy để tiếng Anh: ô gốc trong suốt, chữ định dạng VN đè lên, bấm mở lịch.
- `cloudflare/public/doc-export.js` – Xuất đơn bán / trả / nhập hàng (Excel, theo khoảng ngày, cột như file KiotViet); tài khoản kế toán chỉ thấy 3 nút này ở trang Chứng từ

## Supabase
| id trong app | Tên | Project ref | Kho |
|---|---|---|---|
| `paper` | Kho giấy | `yumopoqiypthuiydeufi` ("minhkhoa-giay-sg", Singapore; dự án cũ Mumbai `yjoygaekfkzwhntcrzan` đã tạm dừng 05/12/2026) | giay |
| `operations` | Kho nẹp · Kho khác · Sổ quỹ | `dfgwvtzhugpyjxtmfqji` ("minhkhoa-sg", Singapore; dự án cũ Sydney `equhyxnqzmsivbfibwgd` đã tạm dừng 05/12/2026) | nep, khac, soquy |

Bản trước (tài khoản nah1310z): paper = `ritzkitdbrjnrhvreyrb`, operations = `mzkjawpzfeqrzwagpmfp`,
app tại https://minh-khoa-quan-ly.nah1310z.workers.dev.

Cả hai project dùng chung schema và Edge Function → sửa DB/function thì áp dụng cho cả hai.

## Chạy thử trên máy
```bash
cd cloudflare && npx wrangler dev
```

## Deploy
Từ máy tính thường (Workers Static Assets):
```bash
cd cloudflare && npx wrangler deploy
```
Khi không tải được assets (ví dụ qua proxy ghi đè header Authorization), đóng gói cả app vào một Worker rồi tải bằng API:
```bash
cd cloudflare && node build-worker.mjs   # tạo dist/worker.js
curl -X PUT "https://api.cloudflare.com/client/v4/accounts/<ACCOUNT_ID>/workers/scripts/minh-khoa-quan-ly" \
  -H "Authorization: Bearer <API_TOKEN>" \
  -F 'metadata={"main_module":"worker.js","compatibility_date":"2026-11-06"};type=application/json' \
  -F "worker.js=@dist/worker.js;type=application/javascript+module"
```
Cả hai cách phục vụ giống nhau (cùng header, SPA fallback, /index.html → /).

## Bảo mật (ghi nhớ khi sửa)
- `cloudflare/public/_headers` có CSP: không dùng `onclick=`/`<script>` nội tuyến (script nội tuyến duy nhất trong index.html được cho phép bằng mã băm sha256 — sửa nó thì phải tính lại băm). Đổi dự án Supabase thì phải sửa `connect-src`.
- Dữ liệu người dùng chèn vào HTML phải qua `__h(...)` (escape).
- Excel đọc/ghi bằng SheetJS 0.20.3 tải từ `cdn.sheetjs.com` (bản npm 0.18.5 có lỗ hổng, không dùng).
- Worker chuyển http → https (301) và gửi HSTS.
- Ngày khoá sổ (`$`/`periodClose`) chỉ admin đổi được — trigger ở `20261207000000_period_close_admin_only.sql`.
- Cầu nối Kho khác cho bên ngoài (chỉ dự án operations): `20261207010000_bridge_khac_hardening.sql`, khoá băm sha256 trong `bridge.keys`, sai 10 lần/15 phút thì chặn IP.

## Lịch sử deploy
- 2026-11-09 · `486cf331` · bản gốc trước khi sửa (assets).
- 2026-11-13 · `e84b1bf1` · Hàng hoá gộp, nhập hoá đơn cũ, sổ quỹ tổng hợp, số dư đầu quỹ, file mẫu, sửa giao diện.
- 2026-11-13 · `4aa98fc8` · đóng/xoá tài khoản ngân hàng, mặt hàng ngừng kinh doanh.
- 2026-11-13 · tài khoản mới (Cloudflare monhpb1999, Supabase minhpb99) · dựng lại DB + Edge Function, app trống với khách "Khách lẻ".
- 2026-11-14 · `09b898c8` (monhpb1999) · nhập/ghi sổ hoá đơn cũ KiotViet, lịch sử HĐ cũ, ghi chú dòng & diễn giải, bán khi tồn âm, gộp mã hàng.
- 2026-11-15 · `9ba1f005` (monhpb1999) · kế toán kho được gộp mã hàng; máy chủ cho phép đổi mã do gộp trên phiếu cân đối đã duyệt (migration 20261115000000 trên cả 2 dự án).
- 2026-11-15 · `de4e53c5` (monhpb1999) · chốt sổ theo kỳ (mk_periods, mk_archive, migration 20261116000000 trên cả 2 dự án), Sổ đã chốt, mở lại kỳ, sao lưu dự phòng IndexedDB.
- 2026-11-15 · `740c011b` (monhpb1999) · lịch sử HĐ cũ tải quá 1.000 dòng + tìm số HĐ toàn bộ; bảng hàng hoá/khách hàng/chứng từ sắp xếp, lọc, chia trang 100 dòng.

## Sửa lần 2 (11/2026)
- Chuyển sang Cloudflare (monhpb1999) và Supabase mới.
- Nhập chứng từ cũ KiotViet: lưu lịch sử hoặc ghi sổ từ ngày chọn; xem lịch sử theo khách / mã hàng.
- Ghi chú dòng, ghi chú hoá đơn, diễn giải in trên hoá đơn; cho bán khi tồn âm.
- Gộp mã hàng (admin và kế toán kho).
- Chốt sổ theo kỳ: Sổ đã chốt, số dư chuyển kỳ, mở lại kỳ gần nhất; sao lưu dự phòng trên máy bằng IndexedDB.
- Lịch sử HĐ cũ tải quá giới hạn 1.000 dòng, tìm số HĐ trên toàn bộ dữ liệu.
- Bảng hàng hoá / khách hàng / chứng từ: sắp xếp theo cột, lọc theo cột, chia trang 100 dòng.
- 2026-11-15 · `6372eb09` (monhpb1999) · đường kẽ dòng/cột đậm hơn ở các danh sách.
- 2026-11-16 · `8dcb5783` (monhpb1999) · thời gian chờ gửi dữ liệu tăng theo dung lượng (sửa lỗi AbortError khi ghi sổ file lớn).
- 2026-11-16 · `04568cf1` (monhpb1999) · **lưu trữ theo dòng** (bảng `mk_rows`, migration 20261117000000 trên cả 2 dự án; cả 4 kho đã chuyển, `mk_spaces.data` giữ nguyên làm bản chỉ đọc), đơn nháp riêng từng người, khoá sổ năm (mở khoá cần lý do).
- 2026-11-16 · `9d5800f9` (monhpb1999) · tăng tốc trang Khách hàng / Hàng hoá / Chứng từ với ~40.000 hoá đơn; nút xoá hoá đơn (admin); nhập phiếu trả hàng KiotViet; chi tiết chứng từ hiện giờ và bấm tên khách xem công nợ.
- 2026-11-17 · `ff3f1fad` (monhpb1999) · migration 20261118000000 (cả 2 dự án) + hàm `minh-khoa-accounts` v2: vai trò **ketoan** (mọi kho, không duyệt; admin bật toàn quyền có hạn), tên nhân viên, màn hình Tài khoản mới; **sổ nhật ký** (`mk_activity`, op `~log` trong `mk_apply_rows`); khách hàng dùng chung các kho + công nợ tổng hợp; số HĐ mới HDG/HDN/HDK; sửa/xoá phiếu trả, cột Thời gian, lọc loại chứng từ, công nợ theo kỳ; hết đơ khi đổi đơn nháp.
- 2026-11-20 · `e5b10d6f` (monhpb1999) · chi tiết chứng từ từ công nợ (có nút sửa), ô sửa đơn chia từng dòng; dòng tổng trên tiêu đề bảng; trang **Nhà cung cấp** (công nợ phải trả, thanh toán, bù trừ với khách); **trang Khách hàng, Sổ quỹ, công nợ khách và NCC mặc định gộp tất cả kho** (phiếu chọn kho ghi sổ).
- 2026-11-20 · `7e4f7a6b` (monhpb1999) · công nợ khách / NCC tính chung một tổng: thanh toán, điều chỉnh, chiết khấu, bù trừ, nợ đầu kỳ ghi vào sổ chung (Sổ quỹ), không chọn kho.
- 2026-11-20 · `daa16389` (monhpb1999) · khoá sổ chuyển cả nợ NCC; 'Nợ cũ' trên hoá đơn tính mọi kho; nhãn vừa là khách vừa là NCC; phiếu bù trừ xem được và có trong nhật ký; chuyển phiếu công nợ về sổ chung; sửa: sửa NCC báo trùng tên, trang gộp không cập nhật sau khi lập phiếu.
- 2026-11-21 · `6997dad3` (monhpb1999) · lưu theo phần thay đổi (RowSync); chỉ mục lịch sử giá / tồn pallet; nhập phiếu nhập cũ từ file KiotViet, màn hình & chi tiết phiếu nhập đủ cột, xuất Excel nhập hàng, sửa phiếu nhập không mất giá.
- 2026-11-21 · `57aaa1ef` (monhpb1999) · trang **Báo cáo** cho admin (điện thoại, popup khách / mã hàng); **Nhật ký chỉ admin** (migration 20261121000000 trên cả 2 dự án); điện thoại: phiếu nhập dạng thẻ, bảng chọn hàng, dòng đơn bán có nhãn, tên hàng ở trang Hàng hoá, thẻ số tiền popup.
- 2026-11-21 · `2456b3dc` (monhpb1999, version id; commit `4b79223`) · **tăng tốc**: trang Khách hàng / Báo cáo / popup công nợ (giờ VN tính trực tiếp, bộ định dạng số dùng chung), bảng chọn hàng (lịch sử bán theo khách gom một lượt), xác nhận đơn (không so dữ liệu 2 lần), mở app từ cache (JSON chuẩn hoá tính khi cần). Đo trên dữ liệu giả lập 43,7k hoá đơn: tổng CPU kịch bản 16,5 → 8,3 s (máy nhanh), 77 → 44 s (CPU ×4); HTML các trang giống hệt bản cũ.
- 2026-11-23 · `da5f3818` (monhpb1999) · **Điều chỉnh công nợ đầu kỳ** (chốt nợ tại thời điểm áp dụng, sửa chứng từ trước đó không đổi số chốt); Sửa / Huỷ phiếu điều chỉnh trong popup; phiếu công nợ chọn thời gian (ngày + giờ).
- 2026-11-23 · `06275fd1` (monhpb1999, commit `46befb7`) · phiếu thu/chi **Huỷ** (kế toán, giữ số, trạng thái "Đã huỷ") / **Xoá** (admin, số không cấp lại), có lý do; số PT/PC theo số lớn nhất; ô nhập tiền có dấu chấm ngăn cách; Xuất đơn bán / trả / nhập hàng theo khoảng ngày; tài khoản kế toán ẩn mọi chức năng nhập file.
- 2026-11-23 · `f7f2b622` (monhpb1999, commit `7976702`) · **Sổ quỹ chung cả xưởng** (một bộ quỹ, lập / sửa phiếu ở trang Sổ quỹ, tiền thu trên hoá đơn ghi vào sổ chung); Hàng hoá lọc nhóm + tổng theo đơn vị; Khách hàng doanh số theo nhóm Giấy / Nẹp / Khác; thẻ kho có khách hàng, đơn giá; popup xác nhận xuất Excel; ô tìm kiếm nổi (mã hàng, khách hàng).
- 2026-11-23 · `1b825888` (monhpb1999, commit `4412749`) · Sổ quỹ: dòng Tổng cộng hiện — thay vì −0 khi không có chi.
- 2026-11-23 · `394e9398` (monhpb1999, commit `26f9467`) · ô gõ tìm mã hàng / khách hàng ở Điều chỉnh tồn kho, Xuất huỷ, sửa hoá đơn, thẻ kho, bù trừ NCC, Sổ đã chốt; ô số lượng không đổi khi lăn chuột.
- 2026-11-23 · `e82e9d7f` (monhpb1999, commit `5730faa`) · **Huỷ / Xoá thống nhất mọi chứng từ** (Huỷ giữ phiếu và số, Xoá hẳn chỉ admin); Sửa phiếu điều chỉnh NCC và bù trừ; migration 20261124000000 trên cả 2 dự án (huỷ / xoá phiếu cân đối chờ duyệt).
- 2026-11-24 · `bb9edb10` (monhpb1999, commit `9f08463`) · **ẩn kho "Sổ quỹ"**: chứng từ sổ chung gắn kho ("Ghi cho kho", phiếu cũ = Kho giấy), công nợ / Sổ quỹ / báo cáo chia theo kho đó; ô nợ chốt nhận số âm.
- 2026-11-24 · `3486023c` (monhpb1999, commit `4b41f25`) · **TẠM THỜI** (sẽ hoàn tác bằng revert commit `4b41f25`): Khách hàng thanh toán nhập nhiều dòng, mỗi dòng một phiếu thu.
- 2026-11-24 · `48670e52` (monhpb1999, commit `43a3efc`) · trả hàng không cần hoá đơn (giá bán gần nhất, sửa được), số TH giữ số chữ số; trang Khách hàng lọc kho; thanh kéo ngang trên bảng rộng. **TẠM THỜI** (revert commit `43a3efc`): phiếu thu nhiều dòng ở Sổ quỹ, `RETURN_FREE` cho sửa / huỷ / xoá mọi phiếu trả.
- 2026-11-25 · `1407cc36` (monhpb1999, commit `ab83858`) · Chứng từ: cột khách hàng, ô tìm dòng đầu, lọc khách | mã hàng; popup công nợ: thanh lọc treo, chỉ 3 nút, nút sửa thông tin khách; Sổ quỹ: mẫu phiếu thu / chi kiểu KiotViet (chọn tiền mặt / tài khoản, tạo loại thu / chi mới, chuyển quỹ tự tạo phiếu đối ứng), nhập phiếu thu chi từ file KiotViet, mã phiếu lấy tiếp đầu mã quỹ. Đã thay phiếu thu nhiều dòng tạm thời của commit `43a3efc`.
- 2026-11-25 · `7f6ca86b` (monhpb1999, commit `eb0b597`) · khách vừa là NCC: so tên giữ dấu (MẠNH DŨNG khách ≠ MẠNH DUNG NCC).
- 2026-11-25 · `c663cc82` (monhpb1999, commit `5678cd9`) · 4 mẫu phiếu thu / chi tiền mặt / ngân hàng kiểu KiotViet (＋ Phiếu thu ▾ / ＋ Phiếu chi ▾ chọn mẫu), Lưu & In, hạch toán KQKD (Báo cáo: Thu nhập khác / Chi phí).
- 2026-11-25 · `8c0cbf78` (monhpb1999, commit `154ce67`) · danh sách khách bỏ nhãn "Cũng là NCC" nhầm; sửa phiếu trả: đổi khách, đơn giá từng dòng; ô ngày hiện dd/mm/yyyy.
- 2026-11-25 · `cc1e1511` (monhpb1999, commit `8a5b819`) · Sổ quỹ: lọc phiếu thu / chi và loại, Excel tách loại / người nộp-nhận / ghi chú; popup công nợ khách: lọc kho, cụm 4 nút trên cùng.
- 2026-11-26 · `0808de6c` (monhpb1999, commit `5223849`) · sửa hoá đơn / phiếu trả ở kho khác từ popup công nợ (chuyển kho rồi mở form); tên công ty trên ảnh hoá đơn (bỏ đậm 800 → Arial Black trên Windows); nút Ảnh hoá đơn: lưu / sao chép / gửi Zalo; popup NCC như popup khách + Chiết khấu thanh toán NCC (CKN…).
- 2026-11-29 · `306bf00b` (monhpb1999, commit `0b97fe7`) · bán hàng: mã bán gần nhất lên đầu bộ lọc, ô SL gõ đè, Enter = Nhập giá cũ, nút ＋ Lót, khung đơn bán rộng hơn, nút xác nhận trên Khách thanh toán (thu gọn), tự mở in 2 liên sau khi xác nhận; hoá đơn in đậm Công nợ cũ / Ghi chú, lề trên 15 mm; nhập hàng: mã nhập tự động khi bỏ trống, NCC trống = Nhà cung cấp lẻ; báo cáo: lọc nhanh Hôm nay / Hôm qua / 7 ngày qua / Tháng này / Tháng trước / Tùy chỉnh. Đã kiểm tra 89 file khớp repo.
- 2026-11-29 · `fddfb6f2` (monhpb1999, commit `7af7191`) · sự cố kho giấy: bản ghi trùng id được đổi id thay vì gộp cả danh sách (mất dòng), phiếu nháp nhập hàng xác nhận lại không dùng lại id; chặn gửi dồn dập (mỗi kho ≤ 40 lệnh lưu / 60 lệnh tải trong 10 giây, quá thì dừng 60 giây, báo tải lại trang). Đã kiểm tra 89 file khớp repo.
- 2026-11-29 · `8bdb3569` (monhpb1999, commit `65edffd`) · sửa gốc sự cố kho giấy: máy chủ báo xung đột bằng PT409 thay cho 40001 (PostgREST tự chạy lại 40001 không giới hạn, mỗi lệnh lưu bị từ chối thành vòng lặp trong máy chủ, hết kết nối 9:20–10:53); app đổi PT409 về '40001'. Migration 20261129000000 + 20261129010000 đã áp dụng cả 2 dự án. Đã kiểm tra 89 file khớp repo.
- 2026-11-29 · `390980ac` (monhpb1999, commit `a82c30c`) · trang Chứng từ hiện lại nút Huỷ phiếu / Xoá phiếu (thiếu từ 23/11); phiếu in không hiện giá bỏ chữ "KHÔNG HIỆN GIÁ" ở tiêu đề; báo cáo bỏ nút Tháng / Quý / Năm. Đã kiểm tra 89 file khớp repo.
- 2026-11-29 · `97e5fbf3` (monhpb1999, commit `98688bf`) · Kiểm kê theo file KiotViet (admin, trang Hàng hoá, `stock-count.js`: về 0 rồi đặt theo Tồn cuối kỳ bằng cặp phiếu cân đối ngày kiểm kê, pallet <MÃ>-ddmmyy-KK, mã mới / ngừng KD / xoá, hoá đơn sau ngày kiểm kê chuyển sang pallet KK); điều chỉnh tồn kho có giờ, nút Lưu tạm (admin, kế toán) / Xác nhận (admin); pallet tồn 0 ẩn, bấm mới hiện. Đã kiểm tra 90 file khớp repo.
- 2026-11-29 · `9b98fe2f` (monhpb1999, commit `02644bc`) · Popup chỉ đóng bằng nút ×; điều chỉnh tồn: chọn mã hàng là mở sẵn mọi pallet tồn khác 0, bỏ dòng Tồn sổ, ô trống = giữ nguyên; Thẻ kho lọc nhanh ngày, xếp mới → cũ; phiếu cân đối đánh số KKN / KKX. Đã kiểm tra 90 file khớp repo.
- 2026-11-30 · `896f494a` (monhpb1999, commit `758289c`) · Admin thấy Người lập trên cửa sổ xem chứng từ, vào thẳng Báo cáo (Hôm nay), không có Trang chủ; chỉ admin sửa quỹ / tài khoản ngân hàng; trang Chứng từ thêm Chi tiết bán hàng (lọc ngày / khách / kho, cột lọc như Excel, xuất Excel). Đã kiểm tra 92 file khớp repo.
- 2026-11-30 · `753fd5dc` (monhpb1999, commit `8b76bae`) · Xoá mã hàng (admin); Chi tiết bán hàng mở tab mới, lọc cột kiểu Excel (mọi bảng), bấm số phiếu sửa chứng từ; Sửa hoá đơn rộng hơn, mỗi dòng một hàng, giá gần nhất của khách, nút Thêm pallet / Lót; Lịch sử bán có Áp dụng giá mới. Đã kiểm tra 92 file khớp repo.
- 2026-11-30 · `c0b47513` (monhpb1999, commit `c378d99`) · Sổ quỹ: admin sửa thông tin tài khoản ngân hàng, cột Thời gian, xuất Excel có định dạng (Quỹ đầu kỳ / Tổng thu / Tổng chi / Tồn quỹ cuối kỳ); phiếu thu chi có ô Thời gian tự điền giờ hiện tại. Đã kiểm tra 93 file khớp repo.
- 2026-12-01 · `6910d130` (monhpb1999, commit `bf2078a`) · Tab mới vào kho dùng gần nhất, Thêm mã hàng ghi tên kho và cảnh báo nhóm khác kho; nhập phiếu nhập hàng cũ mặc định vào kho đang mở; hàng hoá chia loại Hàng hoá / Dịch vụ. Đã kiểm tra 93 file khớp repo.
- 2026-12-01 · `3c23bc8c` (monhpb1999, commit `ada49d6`) · Xoá mã hàng đã có chứng từ thành …{DEL} (diễn giải giữ tên cũ); admin, kế toán thêm nhóm hàng; NCC thanh toán nhiều dòng / điều chỉnh theo mẫu khách; nợ đầu kỳ NCC chọn kho ghi (4 NCC chuyển sang Kho khác). Đã kiểm tra 93 file khớp repo.
- 2026-11-30 · `06dde27c` (monhpb1999, commit `8db8ed8`) · **tải lần đầu song song**: migration 20261130000000 (cả 2 dự án: `mk_pull_bounds` chia khoảng seq ≤ 32 đoạn, `mk_pull_range` ≤ 5.000 dòng/lần), app tải 4 đoạn cùng lúc rồi `mk_pull_rows` lấy phần đổi trong lúc tải, lỗi thì tải tuần tự như cũ (bộ thử: Kho giấy 24,6 s → ~8 s, dữ liệu nạp giống hệt); xin trình duyệt giữ dữ liệu lâu dài (`navigator.storage.persist`); lỗi mạng hiện câu dễ hiểu, xác nhận đơn khi mất mạng báo "Mất mạng – chưa lập được hoá đơn…".
- 2026-12-01 · `30d6540b` (monhpb1999, commit `dde1987`) · **Cron Trigger giữ Supabase hoạt động**: migration 20261201000000 (cả 2 dự án, `mk_keepalive()` cho anon, chỉ trả giờ máy chủ); Worker `scheduled()` gọi hàm này 01:23 và 13:23 UTC (08:23, 20:23 giờ VN) — lịch đặt qua API `workers/scripts/minh-khoa-quan-ly/schedules` từ `dist/crons.json`; đã thử lịch mỗi phút: cả 2 dự án nhận lời gọi, trả 200.
- 2026-11-29 · `d813551c` (monhpb1999, commit `954fec5`) · **xác nhận đơn in nhanh**: tự in ngay khi hộp in hiện (bỏ chờ 350 ms), ảnh hoá đơn chỉ tạo khi bấm nút "Ảnh hoá đơn" (trước đây tạo cùng lúc với lệnh in → in trễ 0,8–0,9 s và app đứng 2–2,5 s sau khi in trên máy yếu).
- 2026-12-01 · `56de8496` (monhpb1999, commit `6e7b175`) · Lịch sử bán gộp hoá đơn của phần mềm cũ (từ 2025), ẩn dòng giá gần nhất trùng hoá đơn, cửa sổ chỉ đóng bằng ×. Cron Trigger giữ nguyên (23 1 * * *, 23 13 * * *). Đã kiểm tra 93 file khớp repo.
- 2026-12-01 · `9e4e7cbd` (monhpb1999, commit `49a4c84`) · **giảm tải toàn bộ lặp lại** (sự cố treo 01/12: 28 lần tải cả Kho giấy / ngày + 4 luồng song song làm máy chủ gói miễn phí quá tải): giữ dữ liệu đã tải của 4 tài khoản dùng gần nhất trên mỗi trình duyệt (trước đây xoá hết tài khoản khác), ghi bộ nhớ máy ngay khi tải xong, tải song song 2 luồng và thử lại từng đoạn; **Worker trả ETag + 304** cho mọi file app (mở lại app: ~450 KB → ~36 KB, vẫn kiểm tra mọi file mỗi lần mở nên không lẫn module cũ / mới; trang HTML `/` không có ETag vì Cloudflare tự bỏ).
- 2026-12-02 · `a68b47f6` (monhpb1999, commit `021f04c`) · **trang Báo cáo đổi tên thành Tổng quan, đọc thêm kho lưu trữ**: kỳ xem chạm vào thời gian đã chốt sổ thì tải chứng từ từ `mk_archive` (4 trang cùng lúc) và dựng lại kho "như chưa chốt" trong bộ nhớ bằng `applyReopen` (`report-archive.js`); lỗi đọc thì không hiện số, có nút Thử lại; chốt sổ lưu thêm `periodClose.seen` (khách / mã đã từng thấy, ~7 KB) cho các chỉ số khách mới / mã mới / dừng mua / dừng bán. **Sửa bộ chặn gửi dồn dập** đếm theo lần lưu (trước đây cắt ngang lần lưu lớn như chốt sổ → xoá dở). Migration 20261201010000 (cả 2 dự án): ngưỡng tự dọn `mk_rows` 2% + 500 dòng (dòng chết Kho giấy 17.855 → 1.320). Kiểm chứng trên bộ thử: chốt sổ thật 2 kỳ liên tiếp, 18 màn hình trước / sau chốt giống hệt. **Chưa chốt sổ trên dữ liệu thật.**
- 2026-12-02 · `4f0be905` (monhpb1999, commit `faff18f`) · Duyệt cân đối tồn kho so tồn sổ đúng giờ kiểm đếm; Lịch sử HĐ cũ lọc theo mã hàng (hiện hoá đơn 2025 trong Lịch sử bán). Cron giữ nguyên. Đã kiểm tra 94 file khớp repo.
- 2026-12-02 · `19f66ffb` (monhpb1999, commit `d6b1b65`) · Kết chuyển công nợ giữa hai khách (phiếu KC…, không cần duyệt); Tổng quan lên đầu menu, báo cáo Khách hàng / Tồn kho thu gọn. Cron giữ nguyên. Đã kiểm tra 95 file khớp repo.
- 2026-12-02 · `f2683d8f` (monhpb1999, commit `22476ab`) · Ẩn nút KiotViet / công nợ tổng hợp / chuyển phiếu về sổ chung; popup lịch sử phiếu nhập; phiếu trả: đúng đơn giá đã sửa + ô thời gian; thẻ kho cột Thời gian + Khách hàng/NCC; lề trái hoá đơn 22,5mm; đủ loại chứng từ; nền trắng trên điện thoại; Tổng quan gọn cho mọi nhân viên (hàm SQL `mk_sales_series` trên cả 2 dự án); trang Hạch toán KD (admin) có lưu chuyển tiền tệ và so sánh kỳ. Cron giữ nguyên. Đã kiểm tra 98 file khớp repo.
- 2026-12-03 · `89b6bbcb` (monhpb1999, commit `4368ed2`) · Công nợ cũ trên hoá đơn tính lại lúc in từ mọi sổ; duyệt cân đối tự tính lại khi tồn pallet đổi sau kiểm đếm; Tổng quan: Hôm nay, bảng lên đầu, tổng phải thu (hàm SQL `mk_receivable` trên cả 2 dự án); admin sửa tên loại thu/chi; ghi chú theo dòng phiếu trả; nhập giá vốn từ Excel. Cron giữ nguyên. Đã kiểm tra 100 file khớp repo.
- 2026-12-03 · `13c0e6fa` (monhpb1999, commit `a20b948`) · Quy tắc 3b: chứng từ trước giờ kiểm đếm đã duyệt bị sửa / huỷ / xoá / lập thêm thì tự lập phiếu cân đối bù chờ admin duyệt. Cron giữ nguyên. Đã kiểm tra 101 file khớp repo.
- 2026-12-04 · `655c6e7d` (monhpb1999, commit `a75bb68`) · Kiểm kê: phiếu KK ghi số tồn chính xác, sổ kho tự tính chênh lệch theo giờ kiểm kê (bỏ phiếu bù 3b); dữ liệu kho giấy: đổi 51 phiếu KKN/KKX thành KK00001–KK00051 (giữ oldDocNo), huỷ 9 phiếu bù chờ duyệt; Tổng quan chỉ tổng phải thu, ngày theo giờ VN; hoá đơn lề trái 17,5mm; giữ vị trí cuộn; thẻ kho bỏ thanh cuộn ngoài; nền bảng trắng; cột chênh lệch phiếu kiểm kê. Cron giữ nguyên. Đã kiểm tra 100 file khớp repo.
- 2026-12-05 · `906a31e3` (monhpb1999, commit `5770c91`) · **Chuyển Kho giấy sang Supabase Singapore** `yumopoqiypthuiydeufi`: chạy lại 18 migration, cấu trúc khớp 100%; chép 119.442 dòng sổ sách, 100.854 lịch sử, 12.248 nhật ký, 8 tài khoản (giữ mật khẩu), mk_spaces ~10 MB (nạp chia nhỏ), bộ đếm; đối chiếu từng dòng khớp; hàm minh-khoa-accounts cùng mã băm. Dự án Mumbai cũ tạm dừng (không xoá). Mọi máy đăng nhập lại một lần · 101 file khớp · cron 23 1 * * *, 23 13 * * * còn nguyên.
- 2026-12-05 · `47b1d063` (monhpb1999, commit `7ab857c`) · Đổi máy chủ Supabase thì bắt đăng nhập lại một lần (nhớ địa chỉ các dự án của lần đăng nhập trước); sửa lỗi sau khi chuyển operations chỉ thấy Kho giấy · 101 file khớp · cron 23 1 * * *, 23 13 * * * còn nguyên.
- 2026-12-05 · `2eda6683` (monhpb1999, commit `d0c75a5`) · **Chuyển dự án operations (nẹp, khác, sổ quỹ) sang Supabase Singapore** `dfgwvtzhugpyjxtmfqji`: chạy lại 18 migration + 2 bảng backup, cấu trúc khớp 100%; chép dữ liệu, 10 tài khoản (giữ mật khẩu), cầu nối Tiến Xuân, bộ đếm; đối chiếu từng dòng khớp; hàm minh-khoa-accounts cùng mã băm. Dự án Sydney cũ tạm dừng (không xoá) · 101 file khớp · cron 23 1 * * *, 23 13 * * * còn nguyên.
- 2026-12-05 · `d7063310` (monhpb1999, commit `edf88d4`) · Sửa nhảy lên đầu trang khi app vẽ lại (Hạch toán giữ bảng khi tải lại); Lịch sử bán: "Áp dụng giá mới" lấy giá dòng (kể cả HĐ cũ) cho hoá đơn đang lập, bỏ cột Giá mới; giá vốn: menu Xuất file Excel (dữ liệu hiện tại / mẫu trống); Hạch toán: tuỳ chọn ngày, tồn cuối kỳ + giá trị tồn theo mã hàng; Sổ quỹ: lọc có / không hạch toán KQKD · 101 file khớp · cron 23 1 * * *, 23 13 * * * còn nguyên.
- 2026-12-05 · `ad1d477e` (monhpb1999, commit `81556b6`) · Chứng từ hiện phiếu thu / chi, điều chỉnh, chiết khấu, kết chuyển ở sổ chung ghi cho kho đang mở; nền dòng bảng Hàng hoá / Sổ quỹ trắng; Khách hàng: bỏ dòng ghi chú, nút lọc kho sang phải, tiêu đề căn giữa, ngày nợ đầu / cuối kỳ xuống dòng; ô Tháng thành danh sách chọn (mặc định tháng này). Cron giữ nguyên. Đã kiểm tra 101 file khớp repo.
- 2026-12-04 · `c14d1107` (monhpb1999, commit `bd58581`) · **chốt sổ khôi phục được khi lưu bị đứt**: migration 20261203000000 (cả 2 dự án: `mk_period_begin` không còn xoá kho lưu trữ của kỳ nháp, thêm `mk_period_abort`); app chạy thử trên bản sao trước khi chốt, khung "Chốt sổ dở dang" có nút Khôi phục / Hoàn tất

## Lưu trữ theo dòng (từ 16/11/2026)
- Mỗi bản ghi của một kho (khách, mã hàng, hoá đơn, phiếu, bút toán, đơn nháp…) là một dòng trong `mk_rows`; giá trị đơn lẻ (số HĐ tiếp theo, ngày khoá sổ…) là dòng `coll='$'` dạng `{"v": …}`.
- App vẫn làm việc trên cùng một trạng thái trong bộ nhớ (`space-store.js`): gửi các dòng thay đổi qua `mk_apply_rows` (kiểm tra phiên bản, chống ghi trùng, giữ quy tắc phiếu cân đối và kỳ đã khoá), lấy phần thay đổi qua `mk_pull_rows`, lưu sẵn trên máy bằng IndexedDB.
- `mk_save_state` từ chối ghi khi kho đã chuyển (app cũ phải tải lại trang).
- Phiếu nhập mua (`purchase-doc.js`, `purchase-import-ui.js`, từ 21/11/2026): màn hình Nhập hàng và chi tiết phiếu đủ cột như mẫu KiotViet (mã nhập hàng, thời gian, mã/tên NCC, ghi chú, mã/tên hàng, ĐVT, ghi chú hàng hoá, SL, giá nhập, giảm giá từng dòng, thành tiền; tổng mặt hàng, tổng SL, tổng tiền hàng, giảm giá, cần trả NCC). "Nhập phiếu nhập cũ (Excel)" đọc file "Danh sách chi tiết nhập hàng" (giữ mã phiếu, mỗi dòng một lô, có nút xoá lần nhập), "Xuất Excel nhập hàng" xuất lại cùng mẫu. Phiếu nhập mua sửa ở màn hình Nhập hàng (giữ mã lô các dòng cũ). Công nợ NCC = Σ (SL × giá nhập − giảm giá).
- Trang **Báo cáo** (`report-page.js`, `report.css`, chỉ admin, chỉ xem, thiết kế cho điện thoại): chọn tháng / quý / năm và kho; đầu trang: tiền bán, số lượng bán (theo đơn vị tính, so với kỳ trước), thu được, tổng phải thu, tổng phải trả, khách mới, khách dừng mua > 15 ngày, mã hàng mới, mã dừng bán > 30 ngày (bấm để xem danh sách); báo cáo khách hàng (đầu kỳ, tăng, giảm, cuối kỳ) và tồn kho (đầu kỳ, nhập, xuất, cuối kỳ). **Nhật ký** chỉ admin xem (migration 20261121000000 trên cả 2 dự án).
- **Điều chỉnh công nợ đầu kỳ** (`debt-anchor.js`, loại mặc định của phiếu điều chỉnh): chốt nợ của khách (cộng mọi kho) tại một thời điểm áp dụng. Mỗi kho có khách đó giữ một phiếu `kind:'anchor'` + dòng công nợ `debt_anchor`; số tiền tự tính lại trước mỗi lần lưu (`recomputeAnchors`, gọi trong RowSync.diffOps, enqueue kiểu cũ, updateSpace, sau khi tải thay đổi) = số chốt (chỉ sổ chung) − nợ của kho đó trước thời điểm áp dụng. Vì vậy sửa / thêm / xoá chứng từ trước thời điểm đó không làm đổi số đã chốt; chứng từ sau cộng tiếp. Danh sách công nợ gộp hiện một dòng cho mỗi phiếu chốt.
- Phiếu điều chỉnh công nợ / chiết khấu (`debt-adjust-edit.js`): popup chứng từ có **Sửa phiếu** / **Huỷ phiếu** (ghi thẳng vào kho chứa phiếu, thường là sổ chung; huỷ cần lý do, bản sao lưu ở deletedDocs; kỳ đã khoá sổ không sửa / huỷ được). Phiếu thanh toán, điều chỉnh, chiết khấu chọn **thời gian** (ngày + giờ), lưu ở `soldAt`.
- Lưu theo phần thay đổi (`row-sync.js`, từ 20/11/2026): mỗi lần lưu chỉ tải các dòng người khác vừa sửa và ghép từng dòng vào dữ liệu đang mở, so một lượt để lấy dòng thay đổi, kiểm tra / đánh lại số chứng từ / tính nợ cũ chỉ trên các dòng đó rồi gửi đi. Dữ liệu đang mở được sửa tại chỗ, không sao chép cả kho. Cùng một dòng bị sửa ở hai nơi (trừ đơn nháp sửa khác trường) → báo xung đột, không ghi đè. Kho còn lưu kiểu cũ (một JSON) vẫn dùng `snapshot-sync.js`.
- 2026-12-07 · `38d960b9` · Bảo mật: chặn XSS + CSP, SheetJS 0.20.3, http→https + HSTS; migration khoá sổ chỉ admin (2 dự án) và gia cố cầu nối Kho khác (operations).
- 2026-12-07 · `28d7b2fa` · Hoá đơn A5: giữ mẫu cũ, tự chia trang đẹp khi dài quá một tờ (trang 2 có đầu trang tiếp theo, chữ ký không bị tách); sửa trang trắng khi in 2 liên.
- 2026-12-07 · `4a7fe386` · Logo Minh Khoa (đăng nhập, thanh trên, favicon, biểu tượng điện thoại + manifest); tài khoản **Sếp (chỉ xem)** (Tổng quan, Báo cáo chi tiết, Hạch toán KD, Khách hàng, Hàng hoá; trên điện thoại có thanh tab ở đáy); Edge Function minh-khoa-accounts v2 trên cả 2 dự án (mật khẩu Sếp ≥ 6 ký tự). 108 file khớp repo.
- 2026-12-08 · `c8fdebdc` · Hoá đơn trả lại mẫu cũ (bỏ tự chia trang), chỉ thêm lề trên 15mm cho trang 2 trở đi; in 2 liên không sinh trang trắng. 108 file khớp repo.
- 2026-12-08 · `5c38cfc` · Lịch sử bán tải 20 dòng/lần + bấm xem HĐ + giờ; Hàng hoá: tồn kho + dự kiến hết hàng; bảng gọn trên điện thoại; Excel định dạng đẹp + chọn kỳ; tự điền giá nhập gần nhất; logo nổi; Dự báo & cảnh báo (nhóm sản xuất, khách ngừng mua, dòng tiền 15/30 ngày). 109 file khớp repo (_headers áp dụng dạng header).
- 2026-12-08 · `14667b1` · Dự báo & cảnh báo (nhóm sản xuất, khách ngừng mua, dòng tiền) chỉ hiện cho tài khoản admin. Mọi file khớp repo.
- 2026-12-08 · `aadece5` · Tìm kiếm chung (Ctrl+K), đầu trang gọn trên điện thoại (nút ⋯ + Bộ lọc), báo mã sắp hết trong 7 ngày, thẻ kho xếp mới → cũ theo giờ; điện thoại: bấm mã hàng mở Thẻ kho/Lịch sử/Sửa, nút + nổi góc phải, chi tiết chứng từ lên trên bảng. Mọi file khớp repo.
- 2026-12-08 · `16e880a` · Điện thoại: thẻ kho cuộn được cả cửa sổ (bộ lọc, số liệu, bảng). Mọi file khớp repo.
- 2026-12-08 · `68d777a` · Dòng tiền dự kiến: đủ cột trên điện thoại, bỏ phiếu khớp sổ/điều chỉnh khỏi dự báo, sửa nút tab; Sổ quỹ gộp Phiếu thu/chi vào ⋯ (chọn quỹ mở ở góc dưới phải); NCC không che cột; tìm kiếm hiện tồn/công nợ/tổng tiền; thẻ kho thu gọn bộ lọc, số liệu 1 dòng; chứng từ đủ cột kéo ngang. Mọi file khớp repo.
- 2026-12-09 · `ceaf779` · Điện thoại: cửa sổ công nợ khách / NCC / lịch sử phiếu nhập thu gọn bộ lọc và nút (⋯); hoá đơn bán dạng thẻ (khách, dòng hàng, tổng tiền, Mở rộng xem thông tin khác); bảng khách hàng, NCC, công nợ đủ cột kéo ngang. Mọi file khớp repo.
- 2026-12-11 · `41a796a` · Hoá đơn in tách từng dòng như lúc lập phiếu (mỗi dòng kèm ghi chú riêng; chỉ gộp dòng cùng mã, giá, diễn giải và ghi chú). Mọi file khớp repo.
- 2026-12-11 · `b882f0a` · Sửa hoá đơn dùng lại mã dòng công nợ / phiếu thu cũ (hai người sửa cùng lúc không còn sinh dòng công nợ trùng). Đã xoá 2 dòng công nợ trùng trên dữ liệu thật (HD132117.03, HDG000525.02). Mọi file khớp repo.
- 2026-12-09 · `af43835c` (monhpb1999, commit `5340eb9`) · Bán hàng: nút ⧉ Sao chép dòng (dòng mới giống hệt, sửa / in riêng); ẩn dòng hướng dẫn dưới tiêu đề các trang (giữ dòng kỳ ở Hạch toán), bỏ chữ hướng dẫn khi tải / đăng nhập · 112 file khớp · cron 23 1 * * *, 23 13 * * * còn nguyên.
