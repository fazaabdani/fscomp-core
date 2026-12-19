# AI WhatsApp Sales Admin

Dokumen ini mencatat kontrak awal fitur AI WhatsApp Sales Admin FS Comp / FS.ID.

## Prinsip Aman

- Produk, stok, harga, status, dan spesifikasi wajib bersumber dari katalog Core.
- AI tidak boleh memiliki stok, harga, atau list produk sendiri.
- AI tidak boleh mengarang harga, stok, garansi, kondisi, rekening, diskon final, atau janji barang pasti ready.
- Komplain, garansi, refund, transfer, nego final, pelanggan marah, dan kasus khusus wajib masuk admin.
- Jika API katalog error atau data produk tidak lengkap, AI tidak menjawab stok dan membuat event untuk admin.

## Customer AI Policy

- `AUTO_SAFE`: AI boleh menjawab info aman seperti katalog, alamat, jam buka, layanan umum, garansi umum, dan stok sederhana dari katalog.
- `ADMIN_ONLY`: AI tidak menjawab otomatis dan percakapan masuk admin.
- `VIP_ADMIN_ONLY`: pelanggan penting, AI tidak ikut menjawab.
- `BLOCKED_AI`: AI tidak boleh ikut percakapan.

Default:

- Pelanggan baru: `AUTO_SAFE`.
- Pelanggan lama setelah deal: `ADMIN_ONLY`, kecuali admin mengubah ke `AUTO_SAFE`.
- Pelanggan VIP: `VIP_ADMIN_ONLY`.

## Status Percakapan

- `OPEN`: percakapan aktif dan masih boleh diproses sesuai policy.
- `PENDING_ADMIN`: perlu perhatian admin, tetapi belum benar-benar handover penuh.
- `WAITING_ADMIN`: AI sudah menyerahkan ke admin dan berhenti membalas sampai admin membuka takeover.
- `CLOSED`: percakapan selesai.
- `DEAL`: sudah closing.
- `LOST`: peluang batal.
- `ARCHIVED`: disimpan sebagai arsip.

Jika admin sudah merespons, `lastAdminResponseAt` harus terisi. AI tidak boleh menyela kecuali `aiTakeoverAllowed = true` atau status kembali `OPEN`.

## HOT dan RISK

Flow HOT:

1. AI mengirim satu pesan jembatan yang aman.
2. AI membuat ringkasan handover.
3. Admin diberi notifikasi.
4. Status percakapan menjadi `WAITING_ADMIN`.
5. AI berhenti membalas sampai admin merespons atau mengaktifkan takeover.

RISK langsung admin, memakai notifikasi dan status `WAITING_ADMIN`.

## Default Setting

- `ai_enabled`: `true`
- `safe_auto_reply_only`: `true`
- `pending_only`: `false`
- `followup_passive`: `false`
- `active_24_hours`: `true`
- `outside_hours_message_enabled`: `true`
- `product_source`: `core_catalog`
- `new_customer_policy`: `AUTO_SAFE`
- `known_customer_policy_after_deal`: `ADMIN_ONLY`

## Migration Tahap 1

Migration `202606230001_wa_ai_sales_admin` bersifat additive-only dan menambah:

- `WaCustomer`
- `WaConversation`
- `WaMessage`
- `WaAiSetting`
- `WaAiEventLog`
- `WaTelegramNotificationLog`

Belum ada endpoint atau UI yang aktif pada tahap ini.

## Fondasi Logic Tahap 2

File fondasi yang disiapkan:

- `lib/wa-ai-policy.ts`: policy engine untuk `AUTO_SAFE`, `ADMIN_ONLY`, HOT, RISK, outside hours, dan admin takeover.
- `lib/wa-ai-catalog.ts`: adapter katalog aman yang hanya membaca unit ready dari Core.
- `lib/wa-ai-responses.ts`: template pesan jembatan, outside hours, fallback katalog error, dan admin handover.
- `lib/wa-ai-telegram.ts`: format notifikasi Telegram dan allowlist event agar tidak spam.
- `lib/wa-ai-settings.ts`: default runtime setting yang sama dengan seed migration.

Tahap ini belum menerima traffic dari WhatsApp/n8n.

## Endpoint Incoming Tahap 3

Endpoint awal:

```text
POST /api/integrations/n8n/wa-incoming
```

Keamanan:

- Wajib header `x-api-key` atau `Bearer` yang cocok dengan `CORE_INTEGRATION_TOKEN`.
- Tidak mengirim WhatsApp otomatis.
- Tidak mengirim Telegram langsung.
- Hanya mencatat incoming message, membuat/memperbarui customer dan conversation, menjalankan policy decision, membuat event log, dan menyiapkan draft response/notifikasi untuk n8n.

Payload minimal:

```json
{
  "phone": "628xxxx",
  "message": "Ada stok laptop budget 4 jutaan?",
  "customerName": "Nama pelanggan"
}
```

Field opsional:

- `messageId`
- `timestamp`
- `intent`
- `leadScore`
- `riskLevel`
- `channel` (`STORE` atau `PERSONAL` — lihat Tahap 7 §Multi-Channel)
- `raw`

## Dashboard Read-Only Tahap 4

Halaman staf:

```text
/wa-ai
```

Akses:

- `admin`
- `sales`

Fungsi tahap ini:

- Lihat jumlah pelanggan WA.
- Lihat percakapan terbaru.
- Lihat status `WAITING_ADMIN`, HOT, RISK, dan queue Telegram.
- Lihat default setting AI.

## Aksi Admin Tahap 5

Dashboard `/wa-ai` dapat mengubah:

- Status percakapan.
- `aiTakeoverAllowed`.
- `customer_ai_policy`.

Setiap perubahan dicatat ke `WaAiEventLog`.

Belum ada pengiriman pesan WA otomatis dari Core.

## Test Tahap 6

Test logic policy tanpa database:

```bash
npm run test:wa-ai
```

Manual test endpoint setelah aplikasi berjalan dan migration sudah diterapkan:

```bash
BASE_URL="http://127.0.0.1:3000"
TOKEN="isi_core_integration_token_di_shell_saja"

curl -sS -o /dev/null -w 'NO_TOKEN=%{http_code}\n' \
  "$BASE_URL/api/integrations/n8n/wa-incoming"

curl -sS -X POST "$BASE_URL/api/integrations/n8n/wa-incoming" \
  -H "content-type: application/json" \
  -H "x-api-key: $TOKEN" \
  -d '{"phone":"628123456789","customerName":"Test WA","message":"mau ambil laptop yang ready hari ini","leadScore":"HOT"}'
```

Hasil yang diharapkan:

- Tanpa token: `403`.
- Dengan token: JSON `ok: true`.
- HOT lead menghasilkan `decision.action = BRIDGE_AND_HANDOVER`.
- Status conversation menjadi `WAITING_ADMIN`.
- Dashboard `/wa-ai` menampilkan percakapan.

## Balasan AI Tahap 7

Sebelum tahap ini, `draftReply` kosong untuk kasus paling umum: pertanyaan produk biasa (`decision.action = AUTO_REPLY`, `allowSafeCatalog = true`). Tahap 7 mengisi bagian itu.

File baru:

- `lib/wa-ai-catalog-reply.ts`: `generateWaAiCatalogReply()`. Ambil sampai 30 unit ready (`getSafeWaCatalogUnits`), kirim ke OpenAI (`OPENAI_API_KEY`, `OPENAI_MODEL`) bersama histori 10 pesan terakhir, minta output terstruktur (`response_format: json_schema`) berupa `{ reply, recommendedUnitIds }`. `recommendedUnitIds` yang tidak ada di daftar unit yang dikirim otomatis dibuang (pagar anti-halusinasi). Kalau OpenAI gagal/timeout (15 detik) atau stok kosong, fallback ke pesan aman, bukan mengarang.
- Prompt sistem punya dua lapis: aturan wajib (hardcoded, di `hardSafetyPreamble`, tidak bisa diubah dari UI) + persona gaya bicara (dari `WaAiSetting` key `ai_sales_persona_prompt`, bisa diedit admin di `/wa-ai`, default di `defaultWaAiPersonaPrompt`).

Intent `GENERAL_SERVICE` (servis umum, rakit PC — bukan klaim garansi) sekarang punya jalur sendiri di `decideWaAiPolicy()`: `AUTO_REPLY` tapi `notifyAdmin: true` dan `nextStatus: PENDING_ADMIN`, balasannya template tetap (`waAiGeneralServiceBridgeMessage()`, konfirmasi "Bisa" dulu baru arahkan cek kondisi/estimasi biaya ke admin) karena belum ada database riwayat servis untuk dibaca AI. Awalnya template ini langsung defer tanpa menjawab ("kami cekkan ulang dulu") — diubah 2026-08-04 karena customer bertanya ya/tidak sederhana ("kalo servis bisa?") butuh jawaban tegas dulu, bukan langsung dialihkan. Sebelumnya kata "servis"/"service" salah ke-match ke `WARRANTY` di `inferWaAiIntent()` — sudah diperbaiki, sekarang hanya "garansi"/"klaim" yang masuk `WARRANTY`.

## Multi-Channel WA Tahap 7

Fonnte bisa terhubung ke lebih dari satu nomor WA (toko, pribadi). Supaya bisa diatur tanpa redeploy:

- Nomor & token tetap di environment variable (`WA_CHANNEL_STORE_NUMBER`, `WA_CHANNEL_PERSONAL_NUMBER`, token Fonnte tetap ikut pola `N8N_SALES_WA.md`/`N8N_DAILY_QC_WA.md`).
- Channel mana yang aktif diatur dari `/wa-ai` (checkbox), disimpan di `WaAiSetting` key `active_wa_channels` (array, default `["PERSONAL"]` — sesuai kondisi Fonnte saat ini yang baru tersambung ke WA pribadi).
- Payload `wa-incoming` menerima field opsional `channel` (`STORE`/`PERSONAL`). Kalau diisi dan channel itu tidak aktif, request langsung dijawab `{ ok: true, skipped: true, reason: "channel_inactive" }` tanpa menyentuh database. Kalau field ini tidak dikirim sama sekali (mis. test lama), gate ini dilewati — tidak memblokir apa pun, demi kompatibilitas mundur.
- `lib/wa-ai-channels.ts` isinya registry channel + `isWaChannelActive()`.

## Setting Tambahan Tahap 7

Migration `202608040001_wa_ai_reply_settings` menambah dua row `WaAiSetting` (idempotent, `ON CONFLICT DO NOTHING` supaya tidak menimpa value yang sudah diubah admin):

- `ai_sales_persona_prompt`
- `active_wa_channels`

## Editor Setting Tahap 7

Dashboard `/wa-ai` sekarang punya form untuk dua setting di atas (sebelumnya read-only). Perubahan tercatat di `WaAiEventLog` (`ADMIN_PERSONA_UPDATE`, `ADMIN_CHANNELS_UPDATE`), mengikuti pola audit yang sama dengan `ADMIN_CONVERSATION_UPDATE`/`ADMIN_CUSTOMER_POLICY_UPDATE` yang sudah ada.

## Tahap 8: Fonnte Langsung ke Core (Tanpa n8n)

Keputusan (2026-08-04): endpoint `wa-incoming` di atas awalnya didesain dipanggil n8n. Setelah dipertimbangkan ulang, jalur masuk-keluar pesan WA dipindah **langsung** Fonnte ↔ Core, tanpa n8n di tengah — n8n punya titik gagal sendiri (kalau container n8n down, WA AI ikut mati) padahal cuma jadi pipa. Policy engine, AI reply, dan seluruh logic di `lib/wa-ai-*.ts` **tidak berubah sama sekali** — yang berubah cuma jalur masuk/keluarnya pesan.

Supaya logic tidak dobel antara jalur lama (n8n) dan jalur baru (langsung), transaksi inti dipindah ke satu fungsi bersama:

- `lib/wa-ai-orchestrator.ts` — `processWaIncomingMessage()`. Isinya persis logic yang sebelumnya ada di dalam `wa-incoming/route.ts`: upsert customer/conversation, simpan pesan, jalankan policy, generate balasan, log event, antre Telegram. Ditambah **rate limit baru**: maksimal 10 pesan masuk per menit per nomor (dihitung dari tabel `WaMessage` yang sudah ada, bukan tabel/Redis baru) — kalau kelewat, request dijawab `{ skipped: true, reason: "rate_limited" }` tanpa diproses AI sama sekali.
- `app/api/integrations/n8n/wa-incoming/route.ts` sekarang cuma pembungkus tipis: validasi payload + panggil `processWaIncomingMessage()`. Tetap ada dan tetap berfungsi persis seperti sebelumnya (dipakai untuk test manual via curl, lihat §Test Tahap 6) — tidak dihapus, cuma tidak lagi dipakai untuk trafik produksi.

Endpoint baru:

- `POST /api/wa/webhook` — dipanggil langsung oleh Fonnte. Field payload Fonnte sudah dicek ke [dokumentasi resmi](https://docs.fonnte.com/webhook-reply-message/), bukan ditebak: `sender` (nomor), `message` (teks), `name` (nama pengirim), `device` (device penerima). Field `device` **belum tahu nilai aslinya** sampai ada webhook asli yang masuk — `resolveWaChannelFromDevice()` di `lib/fonnte-client.ts` akan mengembalikan `null` (tidak dikenali, tidak diblokir) sampai `WA_CHANNEL_STORE_DEVICE`/`WA_CHANNEL_PERSONAL_DEVICE` diisi dengan nilai asli yang dilihat dari payload pertama yang masuk.
- Verifikasi: Fonnte **tidak** mengirim header/signature apa pun untuk webhook masuk (sudah dicek ke dokumentasi resmi kategori webhook, tidak disebutkan sama sekali) — jadi verifikasinya pakai query param secret: daftarkan URL webhook di Fonnte sebagai `https://core.fscomp.id/api/wa/webhook?key=<FONNTE_WEBHOOK_SECRET>`. Dicek lewat `hasFonnteWebhookAccess()` di `lib/api-auth.ts`.
- Kirim balasan: `sendFonnteMessage()` di `lib/fonnte-client.ts`, `POST https://api.fonnte.com/send`, body `application/x-www-form-urlencoded` (**bukan JSON** — API Fonnte pakai form fields, sudah dicek ke dokumentasi resmi), header `Authorization: <FONNTE_TOKEN>`.

Env baru:

```env
FONNTE_TOKEN=...
FONNTE_WEBHOOK_SECRET=...
WA_CHANNEL_STORE_DEVICE=...
WA_CHANNEL_PERSONAL_DEVICE=...
```

Yang **tidak** ikut dipindah: notifikasi Telegram ke admin tetap lewat `app/api/integrations/n8n/wa-telegram-queue` yang di-poll n8n seperti sebelumnya — keputusan ini cuma soal jalur pesan WA customer, bukan jalur notifikasi admin. n8n masih dipakai untuk itu, dan untuk 2 workflow lama (laporan penjualan, reminder QC) yang tidak disentuh sama sekali.

Sebelum live: pasang webhook URL di dashboard Fonnte, kirim 1 pesan test, buka `WaMessage.rawPayload` di Prisma Studio untuk lihat nilai asli field `device`, baru isi `WA_CHANNEL_*_DEVICE` yang benar.

## Tahap 9: Kill Switch dan Filter Grup

Ditambah setelah tes langsung ke nomor WA pribadi Faza (yang juga dipakai chat sehari-hari, termasuk ikut banyak grup):

- **Kill switch `ai_enabled`.** Row ini sebenarnya sudah ada di database sejak migration Tahap 1 (`202606230001_wa_ai_sales_admin`), tapi tidak ada kode mana pun yang membacanya — jadi walau row-nya ada, dia tidak pernah berfungsi jadi saklar. Sekarang `processWaIncomingMessage()` di `lib/wa-ai-orchestrator.ts` mengecek ini paling pertama sebelum apa pun lain (sebelum channel gate, sebelum rate limit). Kalau `false`, semua pesan masuk diabaikan total (`{ skipped: true, reason: "ai_disabled" }`), dari channel mana pun. Togglenya ada di panel paling atas dashboard `/wa-ai` — dipisah dari panel "Kontrol AI" yang lain supaya jadi tombol darurat yang gampang ditemukan.
- **Pesan grup diabaikan otomatis.** Fonnte menandai pesan dari grup lewat field `member` (isi nama/ID anggota grup yang kirim — dokumentasi resmi: hanya terisi untuk pesan grup, kosong untuk chat pribadi). `parseFonnteInboundWebhook()` di `lib/fonnte-client.ts` mendeteksi ini (`isGroupMessage`), dan `app/api/wa/webhook/route.ts` langsung membalas `{ skipped: true, reason: "group_message" }` **sebelum menyentuh database sama sekali** — tidak ada `WaCustomer`/`WaConversation` yang dibuat untuk grup. Ini penting karena nomor WA yang dipakai testing sekarang adalah nomor pribadi Faza yang juga aktif di banyak grup WhatsApp lain.

## Tahap 10: Admin Takeover dan Follow-up Otomatis

**Admin takeover.** `decideWaAiPolicy()` sejak awal sudah punya logic "kalau `lastAdminResponseAt` terisi dan `aiTakeoverAllowed` false, serahkan ke admin" — tapi field `lastAdminResponseAt` tidak pernah ditulis kode mana pun, jadi logic itu tidak pernah nyala. Sekarang ada dua tombol di tiap baris tabel `/wa-ai`:

- **Ambil Alih** (`takeoverWaConversationAction`) — set `status: WAITING_ADMIN`, `aiTakeoverAllowed: false`, `lastAdminResponseAt: now()`. AI langsung berhenti membalas percakapan itu.
- **Kembalikan ke AI** (`releaseWaConversationToAiAction`) — kebalikannya: `status: OPEN`, `aiTakeoverAllowed: true`, `lastAdminResponseAt: null`.

Dropdown status + checkbox manual yang lama tetap ada untuk kontrol lebih detail.

**Follow-up otomatis.** Sama seperti `ai_enabled` dan `lastAdminResponseAt`, field `WaConversation.followupPassiveSentAt` dan setting `followupPassive` sudah ada sejak migration Tahap 1 tapi tidak pernah dipakai. Sekarang:

- `lib/wa-ai-followup.ts` — `isConversationDueForFollowUp()` (murni logic, dites manual: HOT/WARM/COLD pakai ambang jam beda-beda dari setting `follow_up_hours`, hanya untuk percakapan `OPEN`/`PENDING_ADMIN` yang belum pernah di-follow-up dan pesan terakhirnya dari kita — bukan pelanggan yang lagi nunggu dibalas), dan `generateWaAiFollowUpMessage()` (AI generate pesan follow-up natural, pakai persona yang sama, bukan template kaku).
- Setting `follow_up_mode`: `OFF` (default) / `SEMI` / `AUTO`, diatur dari dashboard `/wa-ai`, plus 3 input jam (HOT/WARM/COLD) — migration `202608040002_wa_ai_followup_settings`.
- **SEMI**: baris yang layak di-follow-up dapat pill "Perlu Follow-up" di tabel, admin klik tombol "Kirim Follow-up" manual per baris (tombol ini **selalu ada apa pun mode-nya**, bukan cuma pas SEMI).
- **AUTO**: `POST /api/wa/follow-up-sweep` (auth `CORE_INTEGRATION_TOKEN`, sama seperti endpoint n8n-facing lain) — dipanggil berkala dari luar. Sudah dipasang lewat **Coolify Scheduled Task** (`wa-ai-follow-up-sweep`, jalan tiap jam `0 * * * *`, command `node -e "fetch(...)"` langsung dari container app-nya sendiri — tidak lewat n8n, konsisten dengan prinsip Tahap 8). Endpoint ini no-op kalau mode bukan `AUTO`.
- Follow-up yang terkirim (manual maupun otomatis) menandai `followupPassiveSentAt` supaya tidak dobel-follow-up percakapan yang sama.

## Tahap 11: Bug — Intent Tidak Dikenal Bikin AI Macet Permanen

Ditemukan dari tes langsung: customer menjawab "Saya Mba Mba bukan Mas" (koreksi sapaan) — kalimat ini tidak cocok keyword mana pun di `inferWaAiIntent()`, jatuh ke `UNKNOWN`. Sebelum perbaikan ini, `decideWaAiPolicy()` memperlakukan `UNKNOWN` sebagai "tidak aman", langsung `HANDOVER_ADMIN` dengan `nextStatus: PENDING_ADMIN` — dan begitu status jadi `PENDING_ADMIN`, cabang paling atas `decideWaAiPolicy()` (`status === WAITING_ADMIN || PENDING_ADMIN`) langsung mengunci **semua pesan berikutnya** ke `HANDOVER_ADMIN` juga, apa pun isinya. Akibatnya di tes: pertanyaan lanjutan yang jelas-jelas aman ("Stok yang ready apa saja Kak?", "Budget saya sekitar 3 jutaan") ikut kena template generik "saya teruskan ke admin" — padahal seharusnya STOCK_SIMPLE/CATALOG dan dijawab AI. Sekali macet, tidak ada jalan keluar otomatis — cuma bisa dibetulkan manual lewat tombol "Kembalikan ke AI".

Perbaikan di `lib/wa-ai-policy.ts`:

- `UNKNOWN` dipindah ke `safeIntents` (bukan lagi jatuh ke catch-all `unknown_or_unsafe`). Alasannya: semua intent yang benar-benar berisiko (komplain, refund, garansi, bayar, nego, minta admin) sudah ditangkap cabang `adminRequiredIntents`/`RISK` lebih dulu — begitu sampai ke titik ini, "tidak cocok keyword" jauh lebih sering berarti obrolan biasa yang daftar kata kuncinya belum lengkap, bukan sesuatu yang genuinely berbahaya.
- `allowSafeCatalog` untuk seluruh cabang `safeIntents` (termasuk `GREETING`/`ADDRESS`/`HOURS` yang sebelumnya `false`) diubah jadi selalu `true`. Ketemu sekalian: sebelum ini, sapaan polos seperti "halo" saja tidak dapat balasan sama sekali (`responseDraft()` jatuh ke `return ""` karena tidak ada cabang yang cocok) — bukan cuma `UNKNOWN` yang bermasalah.

Kalau AI-nya sekarang menjawab pertanyaan yang tidak dikenali dengan minta klarifikasi (bukan diam/serah-admin), itu sesuai desain — instruksi persona sudah menyuruh AI nanya balik kalau memang tidak paham maksud customer, bukan mengarang jawaban.

## Tahap 12: Bug — Pertanyaan Servis Juga Bikin AI Macet Permanen (Kasus yang Sama, Jalur Beda)

Ditemukan dari tes langsung 2026-08-04: customer tanya "Kalo servis bisa?", lalu lanjut tanya "Kalo laptop 5jtan yg rekomend apa" dua kali, "Masa ga ada yang cocok buat saya", dan "Tolong bantu jawab yang bener" — semuanya dijawab template generik `waAiAdminRequiredMessage()` ("Siap nggih, untuk bagian ini saya teruskan ke admin...") walau pertanyaan-pertanyaan itu jelas soal katalog, bukan servis.

Akar masalahnya persis pola Tahap 11, tapi lewat jalur `GENERAL_SERVICE` (bukan `UNKNOWN`): cabang `decideWaAiPolicy()` untuk `GENERAL_SERVICE` men-set `nextStatus: "PENDING_ADMIN"` walau `action`-nya `AUTO_REPLY` (bukan handover sungguhan). Begitu status jadi `PENDING_ADMIN`, cabang paling atas `decideWaAiPolicy()` mengunci semua pesan berikutnya ke `HANDOVER_ADMIN`, apa pun topiknya — sama seperti bug Tahap 11.

Perbaikan: `GENERAL_SERVICE` tetap `notifyAdmin: true` (admin tetap diberi tahu ada lead servis, lewat Telegram queue seperti biasa), tapi `nextStatus` dikembalikan ke `"OPEN"` supaya percakapan tidak macet — customer bebas lanjut tanya hal lain (katalog, stok, dst.) dan dijawab normal oleh AI setelah pertanyaan servis dijawab. Dibuat bareng dengan perbaikan isi balasan servis jadi langsung "Bisa" (lihat §Balasan AI Tahap 7 di atas, `waAiGeneralServiceBridgeMessage()`), dan test baru `general service inquiry does not lock the conversation to admin for later messages` di `scripts/test-wa-ai-policy.mjs`.

## Tahap 13: Intent `TROUBLESHOOTING` (Gejala Teknis Umum) + Sapaan Konsisten per Nomor

Dua permintaan Faza dari sesi tes langsung yang sama (2026-08-04):

1. Pertanyaan umum soal gejala/masalah teknis (misal "laptop saya kadang mati sendiri", "kenapa lemot") mau dijawab AI dulu (analisa awal) sebelum diarahkan bawa unit ke toko untuk cek pasti — bukan langsung full handover kosong seperti komplain sungguhan.
2. Sapaan ke customer harus konsisten: kalau nomornya sudah pernah ngobrol dan sapaannya sudah diketahui/dikoreksi, pakai itu terus. Kalau nomor baru, default netral "Kak" — jangan menebak "Mas"/"Mbak" (ini akar masalah bug "Saya Mba Mba bukan Mas" di Tahap 11).

**Intent `TROUBLESHOOTING`** (`lib/wa-ai-policy.ts`):

- `inferWaAiIntent()`: kata kunci gejala umum (`rusak|bermasalah|tidak normal|mati|error|lemot|lag|nge-hang|ngadat`) dipindah dari `COMPLAINT` ke intent baru `TROUBLESHOOTING`. `COMPLAINT` sekarang cuma kata eksplisit (`komplain|keluhan`) — tetap full `HANDOVER_ADMIN` seperti sebelumnya, tidak berubah.
- `decideWaAiPolicy()`: `TROUBLESHOOTING` dengan `customerPolicy AUTO_SAFE` → `AUTO_REPLY`, `allowSafeCatalog: true` (beda dari `GENERAL_SERVICE` yang balasannya template tetap — di sini AI beneran generate jawaban lewat `generateWaAiCatalogReply()`), `notifyAdmin: true`, `nextStatus: "OPEN"` (belajar dari bug Tahap 12, sengaja tidak dibikin `PENDING_ADMIN`).
- Aturan wajib baru di `hardSafetyPreamble` (`lib/wa-ai-catalog-reply.ts`, aturan #6): AI boleh kasih insight kemungkinan penyebab, tapi wajib tutup dengan arahkan bawa unit ke toko (Kajen/Wiradesa) untuk cek pasti — tidak boleh mendiagnosis pasti atau menjanjikan hasil servis/garansi tanpa cek fisik.

**Sapaan konsisten** (field baru `WaCustomer.preferredGreeting`, migration `202608040003_wa_customer_preferred_greeting`):

- Default `null` untuk customer baru → system prompt AI diinstruksikan pakai "Kak" (netral, tidak menebak gender).
- `detectWaGreetingCorrection()` di `lib/wa-ai-policy.ts`: regex sempit yang cuma nyala kalau ada pola eksplisit "bukan mas"/"bukan mbak" (persis kasus nyata "Saya Mba Mba bukan Mas") — sengaja tidak bereaksi ke kata "mas"/"mbak" yang muncul biasa di kalimat (mis. ngomongin orang lain) supaya tidak salah simpan.
- `processWaIncomingMessage()` (`lib/wa-ai-orchestrator.ts`) menjalankan deteksi ini di setiap pesan masuk, update `WaCustomer.preferredGreeting` kalau ketemu koreksi baru, lalu meneruskan nilainya ke `generateWaAiCatalogReply()` supaya konsisten dipakai di semua balasan berikutnya dari nomor yang sama — termasuk balasan yang barusan dikoreksi.
- **Catatan operasional**: migration ini (dan migration-migration sebelumnya) tidak otomatis jalan saat deploy — `Dockerfile`/`package.json` di repo ini cuma jalankan `prisma generate` + `next build`, tidak ada `prisma migrate deploy` di build/start script. Ternyata memang sudah rutin dijalankan manual oleh Faza tiap deploy (dikonfirmasi 2026-08-04: `npx prisma migrate deploy` di container menunjukkan "27 migrations found ... No pending migrations to apply" sebelum PR ini, jadi bukan proses yang selama ini terlewat) — lanjutkan kebiasaan yang sama tiap migration baru ditambahkan.

## Tahap 14: Persona Diganti Total oleh Faza + Aturan Wajib Baru "Lokasi Unit"

2026-08-05, Faza mengganti total `ai_sales_persona_prompt` lewat dashboard `/wa-ai` jadi framework closing sales yang jauh lebih detail (tahapan baca posisi customer, teknik closing, cara menangani keberatan, dll) — ini murni perubahan data di database, tidak menyentuh kode sama sekali, jadi tidak ada PR terkait isi personanya. `defaultWaAiPersonaPrompt` di kode (`lib/wa-ai-catalog-reply.ts`) cuma fallback kalau setting DB kosong — sudah diselaraskan juga dengan instruksi gaya (emoji pembuka + list lengkap kalau diminta) tapi ini tidak berpengaruh ke behavior live milik Faza karena setting DB-nya sudah ada isi.

Satu permintaan dari sesi yang sama masuk kode (bukan cuma persona), karena ini soal keselamatan transaksi bukan gaya bicara: **aturan wajib #7** di `hardSafetyPreamble` — setiap kali AI membahas unit tertentu (ditanyakan atau direkomendasikan), wajib sebutkan lokasinya sekarang (Kajen/Wiradesa, dari field `lokasi` di STOK_TERSEDIA yang sudah dikirim ke model). Alasan: kalau tidak disebutkan tiap kali, ada risiko nyata customer datang ke toko yang ternyata tidak ada unitnya. Sengaja dijadikan hardcoded (bukan ditambahkan ke persona yang bisa diedit/hilang admin) karena kelasnya sama dengan aturan wajib lain (jangan mengarang stok/harga, dst) — bukan preferensi gaya yang boleh berubah-ubah.

## Tahap 15: Tahap 1 dari Analisis Bot (19 Des 2026) — Bot Tidak Mengunci, Info Toko, Pemilah Servis vs Beli

Dasar: [ANALISIS_BOT_WA_2026-12-12.md](ANALISIS_BOT_WA_2026-12-12.md). Belum di-deploy dan belum ada migration (tidak ada kolom baru).

**Salah baca kata (A3).** Semua pola di `inferWaAiIntent()` (`lib/wa-ai-policy.ts`) sekarang memakai batas kata. Sebelumnya "kurang lebih" dan "internetan" terbaca nego, "specs" terbaca minta admin ("cs"), "lagi" terbaca laptop lag, lalu percakapan terkunci ke admin.

**Pertanyaan sebelum beli tidak lagi mengunci (A2).** Dua intent baru, keduanya dijawab bot (`safeIntents`):
- `WARRANTY_INFO`: "garansinya berapa lama?". `WARRANTY` (klaim) hanya kalau ada kata klaim, atau garansi + masalah/riwayat beli ("kemarin", "rusak", "nota").
- `PAYMENT_INFO`: "bisa transfer/COD/cicil?". `PAYMENT` (ke admin) hanya untuk niat bayar: rekening, "sudah transfer", "mau dp/booking".
- Nego tetap ke admin (belum ada aturan nego dari Faza).

**Bot diam setelah diserahkan (A1).** Pesan jembatan "saya teruskan ke admin" hanya dikirim sekali, saat pertama diserahkan (`handoverSendsBridgeMessage()`). Selama `WAITING_ADMIN`, setelah "Ambil Alih", dan untuk pelanggan VIP/Admin only, bot tidak membalas apa-apa.

**Jam buka (A6/A7).** `defaultStoreOperationalHours`: Senin-Sabtu 09.00-17.00, Ahad libur (konfirmasi Faza 19 Des 2026). Di luar jam itu bot tetap menjawab dari katalog (bukan template saja), tapi diberi `STATUS_TOKO`: tidak menyuruh datang, menyebut jam buka, datang di luar jam harus janjian. Pesan jembatan ke admin ditambah catatan jam buka saat toko tutup.

**Info Toko.** Setting `store_info` (diedit di `/wa-ai`, default `defaultWaAiStoreInfo`): jam, lokasi, garansi (hardware 3 minggu, software 3 bulan), bonus (tas + mouse), servis/rakit, cara bayar, kirim, nego. Baris "(belum diisi)" dijawab AI "dicek admin dulu". Aturan wajib #9: hanya menyebut yang tertulis di INFO_TOKO. **Alamat lengkap, cara bayar, kirim/COD, dan aturan nego masih kosong, perlu diisi Faza.**

**Pemilah servis vs beli (nomor yang sama dipakai untuk keduanya).** `detectWaAiTopic()` / `resolveWaAiTopic()`:
- Topik per pesan: `BELI`, `SERVIS`, `RAKIT`, atau `BELUM_JELAS` (campuran, mis. "laptop lama rusak, mau beli baru").
- **Lengket:** pesan tanpa kata kunci ("berapa biayanya?", "lenovo ideapad 3") mengikuti topik sebelumnya, selama pesan sebelumnya < 12 jam. Topik disimpan di `payload.topic` event `WA_INCOMING_POLICY_DECISION` (tanpa kolom baru).
- `SERVIS`/`RAKIT`: AI mode servis, **tanpa stok laptop** (tidak menawarkan unit), menanyakan tipe dan keluhan, tidak menyebut biaya, mengarahkan bawa ke toko sesuai jam. Pertama kali dijawab template `waAiGeneralServiceBridgeMessage()`.
- `BELUM_JELAS`: AI diminta menanyakan satu kalimat "mau cari laptop atau servis?" sebelum menawarkan unit.
- Telegram admin diberi label topik dan link `wa.me` ke pelanggan; topik servis selalu memberi tahu admin (maksimal sekali per jam per percakapan).
- Dashboard `/wa-ai` menampilkan topik di kolom Status.

**Test:** `npm run test:wa-ai` (26 tes, termasuk batas kata, garansi/bayar, jam buka, pesan jembatan sekali, topik lengket).

**Belum dikerjakan (lihat analisis):** gabung gelembung chat, deteksi balasan admin dari HP, penyaringan stok per budget + tiga pilihan, ukuran layar/foto di data stok, ringkasan mingguan, aturan nego, nomor 0816660056 belum dipasang di `WA_CHANNEL_STORE_NUMBER`/`WA_CHANNEL_STORE_DEVICE` (butuh nilai `device` asli dari webhook Fonnte).

## Tahap 16: Urutan 1 — Terima, Tunggu, Balas Sekali (19 Des 2026)

Dasar: bagian H/I [ANALISIS_BOT_WA_2026-12-12.md](ANALISIS_BOT_WA_2026-12-12.md). **Butuh migration `202612190001_wa_reply_due` (kolom `WaConversation.replyDueAt`) SEBELUM kode ini jalan** (semua query WaConversation memilih kolom itu; tanpa migration webhook dan dashboard error). Migration aditif dan idempotent.

**Sebelum:** webhook menunggu semua proses (termasuk AI sampai 15 dtk), tiap gelembung chat dibalas sendiri-sendiri.

**Sekarang, dua tahap (`lib/wa-ai-orchestrator.ts`):**
1. `receiveWaIncomingMessage()`: cek saklar/nomor/duplikat/rate limit, simpan pesan, set `replyDueAt = sekarang + jeda`. Tiap gelembung baru menggeser `replyDueAt`. Webhook langsung menjawab Fonnte, lalu `scheduleWaReply()` memasang timer.
2. `processWaConversationReply()`: klaim atomik (hanya satu proses yang menang; "sewa" 2 menit), gabung semua gelembung yang belum dijawab (`collectPendingInbound`), jalankan keputusan kebijakan, susun balasan, kirim lewat Fonnte, lalu kosongkan `replyDueAt`.

**Jeda (`replyDelayMs`):** standar 15 dtk. Pertanyaan utuh (berakhiran "?" atau >= 40 huruf) 9 dtk; potongan pendek (<= 12 huruf, mis. "kak") 22,5 dtk. Diatur lewat setting `reply_debounce_seconds` di `WaAiSetting` (0-60; 0 = langsung). Belum ada tampilan di dashboard.

**Pengaman:**
- `/api/wa/sweep` (POST, header `x-api-key: CORE_INTEGRATION_TOKEN`) memproses balasan yang lewat jatuh tempo tapi belum terkirim (server restart saat menunggu, atau proses mati di tengah). Pasang Coolify Scheduled Task tiap menit: `curl -s -X POST -H "x-api-key: $CORE_INTEGRATION_TOKEN" https://core.fscomp.id/api/wa/sweep`. Tanpa itu, sapuan kecil tetap jalan tiap ada pesan masuk baru, tapi pesan terakhir sebelum restart bisa menunggu sampai ada pesan berikutnya.
- Admin sudah membalas lewat dashboard saat bot menunggu: bot tidak menimpali (`nothing_pending`).
- Saklar AI dimatikan saat bot menunggu: tidak membalas.
- Pelanggan menulis lagi saat AI menyusun jawaban: jawaban basi dibuang (event `WA_REPLY_SUPERSEDED`), semua gelembung diproses ulang bersama. Hanya untuk jawaban AI; pesan jembatan ke admin tetap dikirim.
- Error saat memproses: dicatat di event `WA_REPLY_PROCESS_FAILED`, tidak diulang terus-menerus.
- Jalur n8n lama (`processWaIncomingMessage`) tetap sinkron tanpa jeda dan mengembalikan balasan ke pemanggil.

**Pengujian:** `npm run test:wa-ai` (29 tes, logika murni) + uji integrasi 8 skenario di database Postgres sementara (3 gelembung dibalas sekali, sapuan, dua pemroses serentak, belum jatuh tempo, admin sudah membalas, jalur n8n, serah ke admin sekali lalu diam, saklar mati). Semua lulus. **Belum teruji:** pemanggilan OpenAI/Fonnte sungguhan (stok di database uji kosong, Fonnte ditiru) dan skenario "pelanggan menulis saat AI menyusun jawaban".

**Pasca-deploy, cek:** (1) jalankan migration lebih dulu; (2) kirim 3 pesan beruntun ke nomor uji, harus satu balasan; (3) lihat `rawPayload` pesan masuk dari iklan Meta di tabel `WaMessage` untuk mengetahui apakah Fonnte menyertakan data sumber iklan (dipakai untuk label sumber lead).

## Tahap 17: Urutan 2 — Profil Pelanggan dan Asal Chat (19 Des 2026)

Dasar: bagian H/I/J [ANALISIS_BOT_WA_2026-12-12.md](ANALISIS_BOT_WA_2026-12-12.md). **Butuh migration `202612190002_wa_customer_profile` (kolom `WaCustomer.profile`, `leadSource`, `leadSourceNote`) SEBELUM kode ini jalan**, setelah `202612190001`. Aditif dan idempotent.

**Profil kebutuhan (`lib/wa-ai-profile.ts`, murni, aturan kata, bukan AI):** budget (4 jt, 4,5 juta, 3-4 juta, maks 5 jt, di atas 6 jt, Rp 4.500.000, 900rb), pemakaian (kuliah, sekolah, kantor, gaming, desain/editing, coding, jualan online, meeting online), merek, ukuran layar, touchscreen, unit dari tautan katalog ("tertarik dengan Unit 29-B5"), keberatan (harga, ragu kondisi, baterai, cicilan, pengiriman). Disimpan di `WaCustomer.profile`; budget terbaru menggantikan yang lama, daftar bertambah tanpa duplikat. Diperbarui di tahap balas (`processWaConversationReply`) dari gabungan gelembung.

**Dipakai AI:** blok `PROFIL_PELANGGAN` di prompt berisi yang SUDAH diketahui (jangan ditanya ulang) dan yang BELUM (tanya satu saja), pelanggan baru atau lama, dan tiap unit di stok bertanda `sudahDitawarkan` bila pernah direkomendasikan (disimpan di `profile.offeredUnitIds`, maks 12). Nama dan nomor pelanggan tidak masuk prompt. Aturan wajib #11 di `hardSafetyPreamble`.

**Pelanggan lama:** nomor dicocokkan ke `Sale.buyerPhone` (dibersihkan dari spasi/tanda, tanpa transaksi void) lewat query mentah; bila ada, `isKnownCustomer` dan `lastDealAt` diisi. Bot menyapa hangat tanpa menyebut detail nota.

**Asal chat:** `detectLeadSource()` di `receiveWaIncomingMessage`, dicatat sekali dan tidak ditimpa. Kosakata sama dengan kasir (`Sale.leadSource`: IKLAN_META, KATALOG, INSTAGRAM, TIKTOK_FB, REFERRAL, ...), jadi nanti bisa dicocokkan ke penjualan. Aturan bawaan: tautan katalog (teks "Harga di katalog", "saya cari PC dengan budget") = KATALOG; kata "dari iklan / lihat iklan / iklan fb / iklan ig / [iklan / #iklan" = IKLAN_META; muatan mentah webhook yang memuat penanda iklan Meta (ctwa, referral, ad_id) = IKLAN_META. Bisa ditambah lewat setting `lead_source_rules` (JSON `[{"source":"IKLAN_META","contains":["promo natal"]}]`). **Agar chat iklan Meta terhitung: isi teks pesan otomatis (prefilled message) di iklan Click-to-WhatsApp dengan kata "iklan", mis. "Halo FS Comp, saya lihat iklan laptop ..."**. Chat tanpa petunjuk dibiarkan kosong (belum diketahui), tidak ditebak.

**Terlihat di:** notifikasi Telegram (Pelanggan lama, Sumber, Kebutuhan) dan kolom Customer di `/wa-ai`.

**Pengujian:** `npm run test:wa-ai` (37 tes) + 12 skenario integrasi di Postgres sementara (termasuk profil sampai ke prompt, unit yang sudah ditawarkan ditandai, nomor tidak bocor ke prompt, asal chat tidak ditimpa, pelanggan lama dari nota, jawaban basi dibuang saat pelanggan menulis lagi). OpenAI dan Fonnte ditiru; stok katalog di tes adalah data palsu.

**Catatan:** nomor WA toko 0816660056 = `62816660056`, sama dengan tautan WhatsApp di katalog (lengkap). Pengaturan `WA_CHANNEL_STORE_NUMBER` / `WA_CHANNEL_STORE_DEVICE` di Coolify belum dipasang.

## Tahap 18: Urutan 3 — Langkah PAHAM (19 Des 2026)

Dasar: bagian H/I [ANALISIS_BOT_WA_2026-12-12.md](ANALISIS_BOT_WA_2026-12-12.md). **Tanpa migration baru.** Belum di-deploy.

**Masalah:** maksud pelanggan dibaca dari kata kunci saja, jadi kalimat yang tidak memuat kata kunci ("pelayanan kalian bikin saya emosi", "yang kemarin gimana kelanjutannya") jatuh ke UNKNOWN.

**Langkah PAHAM (`lib/wa-ai-understand.ts`):** AI kecil mengisi formulir JSON tentang gabungan gelembung yang belum dijawab: topik (beli/servis/rakit/belum jelas), intent, suasana (netral/senang/ragu/kesal/buru), perlu manusia (alasan), budget, pemakaian, merek, layar, touchscreen, keberatan. Semua nilai dari daftar tetap (JSON schema strict), lalu divalidasi lagi di kode (`sanitizeUnderstanding`): nilai di luar daftar dibuang, angka tak masuk akal dibuang, keluaran rusak = ditolak. AI ini tidak menulis balasan, tidak melihat stok/harga, dan tidak menerima nama/nomor pelanggan. Isi chat diperlakukan sebagai data (ada instruksi anti-injeksi).

**Aturan keselamatan penggabungan (`combineUnderstanding`):**
- AI hanya boleh MENAIKKAN ke admin (marah, nego, bayar, minta admin, di luar kemampuan), tidak pernah menurunkan. Intent berisiko dari kata kunci (komplain, refund, klaim garansi, bayar, nego, minta admin) tidak bisa diganti AI.
- AI mengganti intent hanya bila hasil kata kunci lemah (UNKNOWN, sapaan, katalog, stok, alamat, jam).
- Angka budget dari kata kunci menang atas tebakan AI; pemakaian, merek, keberatan digabung.
- Topik: kata kunci dulu, lalu topik AI (kecuali "belum jelas"), lalu topik sebelumnya.
- Suasana RAGU/BURU menambah arahan nada ke penulis (`moodGuidance`); tampil di Telegram.

**Kapan dilewati (hemat biaya, tanpa risiko):** setting `understand_enabled` = false; jalur n8n yang sudah memberi intent; pelanggan bukan AUTO_SAFE; sudah di tangan admin (WAITING_ADMIN atau admin sudah membalas dan AI tidak boleh takeover); kata kunci sudah memastikan perlu admin. Dijalankan sebelum transaksi database (memanggil jaringan, batas 8 detik). Gagal/timeout = bot memakai kata kunci seperti sebelumnya, tidak pernah menghambat balasan. Pemahaman dibuang bila gelembung berubah sejak AI membacanya.

**Model:** `OPENAI_MODEL_SMALL` bila diisi (disarankan model kecil dan murah), selain itu `OPENAI_MODEL`. Belum diisi di Coolify; tanpa itu langkah ini memakai model yang sama dengan penulis.

**Terekam:** event `WA_INCOMING_POLICY_DECISION` memuat `understood`, `mood`, `escalatedByAi`, sehingga ketepatan AI bisa ditinjau nanti.

**Pengujian:** `npm run test:wa-ai` (43 tes) + 18 skenario integrasi di Postgres sementara, termasuk: marah tanpa kata kunci dinaikkan ke admin, AI tidak bisa menurunkan intent bayar, PAHAM gagal tetap dibalas, topik/kebutuhan/suasana sampai ke penulis, saklar `understand_enabled`. OpenAI ditiru; **belum diuji dengan model sungguhan**, jadi ketepatan pembacaan AI baru bisa dinilai lewat set tes (urutan 11) atau pemantauan nyata.

### Status deploy (19 Des 2026)
- Urutan 1, 2, dan 3 sudah live di produksi (commit `c3a61b9f`, `8fb90fe6`, `cd4dec34`). Migration `202612190001_wa_reply_due` dan `202612190002_wa_customer_profile` dijalankan lebih dulu (aditif, idempoten) lalu tercatat lewat `prisma migrate deploy`.
- **Cron sapuan terpasang** di server toko (user `faza`): `* * * * * $HOME/wa-sweep.sh` memanggil `/api/wa/sweep` dari dalam container (token dibaca dari environment container, tidak ada di file). Log hanya terisi saat ada yang diproses atau error: `~/wa-sweep.log`. Cadangan crontab lama: `~/crontab.bak-20261219`. Skrip mencari container lewat nama `lhbr78ngql5noay0zul1gxok`, jadi tetap jalan setelah redeploy.
- Belum terpasang di Coolify: `OPENAI_MODEL_SMALL` (model kecil untuk PAHAM), `WA_CHANNEL_STORE_NUMBER`, `WA_CHANNEL_STORE_DEVICE`.
- Belum diuji dengan chat sungguhan: kirim 3 pesan beruntun ke 0816660056 (harus satu balasan) dan cek `WaMessage.rawPayload` pesan dari iklan Meta.

## Tahap 19: Urutan 4 — Pusat Pengetahuan dan Belum Terjawab (19 Des 2026)

Dasar: bagian I [ANALISIS_BOT_WA_2026-12-12.md](ANALISIS_BOT_WA_2026-12-12.md). **Ada migration baru** `202612190003_wa_ai_knowledge` (2 tabel baru, aditif, idempoten). Belum di-commit dan belum di-deploy.

**Halaman:** `/wa-ai/pengetahuan` (tautan dari `/wa-ai`, menampilkan jumlah pertanyaan belum terjawab). Hak akses sama dengan `/wa-ai` (admin dan sales).

**Pusat Pengetahuan (`WaAiKnowledge`):** satu entri = satu fakta resmi. Kolom: judul, kategori (jam/lokasi, garansi, bayar, kirim, nego, servis, rakit, retur, promo, lain), jawaban (maks 1200 huruf), kata pemicu (opsional, maks 12), status AKTIF/DRAF, berlaku mulai/sampai (hari WIB, akhir hari 23.59). Tambah, ubah, aktifkan/jadikan draf, hapus (dua langkah). Semua perubahan tercatat di `WaAiEventLog` (`ADMIN_KNOWLEDGE_UPDATE`, memuat nilai sebelumnya).

**Cara bot memakainya (`lib/wa-ai-knowledge.ts`, `wa-ai-knowledge-store.ts`):**
- Hanya entri AKTIF dan di dalam masa berlaku yang masuk prompt penulis, sebagai blok `PENGETAHUAN_TOKO`. Promo yang lewat tanggal otomatis berhenti dipakai.
- Entri yang kata pemicunya cocok dengan 4 chat terakhir pelanggan didahulukan; sisanya menurut urutan kategori. Batas 30 entri dan 5000 huruf, tiap jawaban dipotong di 700 huruf, supaya prompt tidak membengkak.
- Bila `INFO_TOKO` dan `PENGETAHUAN_TOKO` bertentangan, bot mengikuti `PENGETAHUAN_TOKO` (aturan 9 di prompt). Harga dan stok unit tetap hanya dari katalog.
- Kotak "Info Toko" lama tetap dipakai; Pusat Pengetahuan menambah, bukan menggantikan.
- Gagal membaca tabel pengetahuan tidak pernah menggagalkan balasan (bot jalan dengan `INFO_TOKO` saja).

**Belum Terjawab (`WaAiUnanswered`):** penulis kini mengisi field `unansweredQuestion` bila pelanggan menanyakan fakta/kebijakan toko yang tidak ada di `INFO_TOKO`/`PENGETAHUAN_TOKO` (bukan pertanyaan stok atau harga unit). Pertanyaan dibersihkan dulu (nomor telepon, email, tautan disamarkan; maks 160 huruf) lalu dicatat hanya bila jawaban benar-benar terkirim (jawaban basi tidak mencatat). Pertanyaan semakna digabung lewat kunci kata + kemiripan (Jaccard >= 0.6, kunci kurang dari 3 kata hanya cocok bila persis sama), jumlah tanya naik. Yang sudah SELESAI lalu ditanyakan lagi dibuka kembali; yang DIABAIKAN tidak dibuka lagi. Admin menekan **Jawab & simpan** (judul sudah terisi dari pertanyaan) dan jawabannya jadi entri aktif sekaligus menutup pertanyaan itu.

**Sengaja belum:** aturan nego berupa angka (batas diskon per kategori dan siapa yang memutuskan). Selama bot belum boleh menawar, nego tetap diserahkan ke admin; angkanya baru berguna bersama mode saran Telegram (urutan 9).

**Pengujian:** `npm run test:wa-ai` 49 tes (entri aktif/draf/kedaluwarsa, urutan pemicu, batas ukuran, sanitasi nomor/email/tautan, pengelompokan kemiripan) + 22 skenario integrasi di Postgres sementara (entri aktif masuk prompt, draf dan promo kedaluwarsa tidak, tanpa entri tetap jalan, pertanyaan digabung dan nomor disamarkan, buka lagi/abaikan, jawaban basi tidak mencatat). OpenAI ditiru. **Belum diuji:** tampilan halaman dan aksi formulir di browser (butuh login), dan apakah model sungguhan mengisi `unansweredQuestion` dengan tepat (risiko: terlalu sering atau terlalu jarang mengisi; pantau halaman Belum Terjawab beberapa hari pertama).

**Saat deploy:** jalankan migration `202612190003_wa_ai_knowledge` lebih dulu. Halaman `/wa-ai` menghitung pertanyaan belum terjawab, jadi error bila tabelnya belum ada.

## Tahap 20: Urutan 5-8 — CARI, TULIS, PERIKSA, KIRIM (19 Des 2026)

**CARI (`lib/wa-ai-pick.ts`, kode murni).** Penulis tidak lagi menerima 30 unit dan memilih sendiri. Kode menyaring stok menurut profil pelanggan (budget, pemakaian, merek, layar, touchscreen) lalu memilih maksimal 3 unit dengan peran: `PAS` (paling sesuai), `HEMAT` (lebih murah), `NAIK_SEDIKIT` (di atas budget, dengan alasan), atau `PILIHAN_PELANGGAN` bila pelanggan menyebut unit tertentu. Unit yang sudah pernah ditawarkan dihindari bila ada alternatif. Mode hasil: `PICKED`, `NEEDS_INFO` (kebutuhan belum cukup: penulis tidak menerima unit dan diminta menanyakan SATU hal), `EMPTY` (tidak ada yang cocok: jujur, tawarkan dicatat), `FULL_LIST` (pelanggan minta daftar lengkap: maks 40 unit tanpa pemilihan, dicek lebih dulu daripada topik), `NO_PICK` (topik belum jelas), `SERVICE`. Data stok bertambah: ukuran layar, touchscreen, lampu keyboard, sidik jari. Batas ambil katalog naik dari 20 menjadi 200 unit.

**TULIS.** Prompt menerima `peran` dan `alasanDariSistem` per unit, catatan sistem (mis. "tidak ada merek X, ini yang terdekat"), dan aturan format: 1-3 gelembung pendek dipisahkan baris kosong, tanpa markdown, tanpa template. Model penulis dibaca dari `WA_AI_MODEL`, jatuh ke `OPENAI_MODEL` bila kosong. `OPENAI_MODEL_SMALL` tetap untuk langkah PAHAM.

**PERIKSA (`lib/wa-ai-compose.ts` `verifyReply`).** Sebelum dikirim, balasan diperiksa kode: nominal harus ada di data unit, budget/pesan pelanggan, atau INFO_TOKO/PENGETAHUAN_TOKO (toleransi 1,5%); tidak menjanjikan stok pasti atau bisa nego/diskon; kata diskon hanya bila tertulis di sumber sah; masa garansi harus sama dengan yang tertulis; ukuran SSD/RAM, tingkat prosesor, dan inci harus ada pada unit yang dibahas. Gagal: penulis diminta menulis ulang SEKALI dengan daftar masalahnya. Gagal dua kali: balasan TIDAK dikirim; pelanggan dapat pesan aman ("saya minta admin yang lanjut bantu"), percakapan jadi `WAITING_ADMIN`, event `WA_REPLY_VERIFY_FAILED` dicatat, dan admin diberi tahu. Bug yang ditemukan tes: "Rp1.000.000" tanpa spasi sebelumnya tidak terbaca sebagai nominal; sudah diperbaiki beserta tesnya.

**KIRIM.** Balasan dipecah per gelembung (`splitBubbles`), dikirim berurutan dengan jeda mengetik 0,9-4,5 detik (`typingDelayMs`). Riwayat tetap satu catatan `AI_OUTBOUND`. Pesan template (jembatan ke admin, di luar jam, dll.) sengaja satu gelembung. Event `WA_REPLY_COMPOSED` mencatat mode, pilihan, dan apakah ditulis ulang.

**Telegram langsung dari Core.** Bila `TELEGRAM_BOT_TOKEN` dan `TELEGRAM_LEAD_CHAT_ID` terpasang di Core, notifikasi admin dikirim langsung (tidak menunggu n8n) lalu baris antreannya ditandai `SENT`. Bila belum terpasang, perilaku lama berlaku: baris tetap `QUEUED` untuk diambil n8n. **Temuan produksi 19 Des 2026: kedua variabel itu KOSONG di container Core, dan 24 baris antrean Telegram macet `QUEUED` (terakhir 5 Agu 2026).** Artinya notifikasi admin dari bot belum pernah sampai; pasang dua variabel itu di Coolify supaya nego/komplain benar-benar membunyikan Telegram.

## Tahap 21: Urutan 9, 11-13 — Saran, Coba Bot, Ringkasan, Follow-up (19 Des 2026)

**Mode saran (`lib/wa-ai-suggest.ts`).** Untuk intent nego, komplain, klaim garansi, refund, dan pembayaran bot tetap menyerahkan ke admin (aturan lama), tetapi kini juga menyiapkan DRAF balasan untuk admin, dengan panduan per jenis (nego: jangan setuju/tolak angka; komplain: empati tanpa mengakui salah; dst.). Draf melewati pemeriksa yang sama; yang gagal dibuang (admin menulis sendiri). Draf disimpan sebagai event `WA_REPLY_SUGGESTION`, TIDAK pernah dikirim otomatis. Di `/wa-ai` muncul kotak "Saran balasan dari bot" pada percakapan itu: admin boleh mengubah teks lalu menekan **Kirim ke pelanggan** (`sendWaSuggestionAction`): terkirim sebagai `ADMIN_OUTBOUND`, percakapan diambil alih admin, AI berhenti. Kegagalan membuat saran tidak pernah mengganggu alur utama.

**Coba Bot (`/wa-ai/coba`).** Ketik pesan pelanggan contoh dan lihat balasan lengkap (topik, mode pilihan, hasil pemeriksa, gelembung), tanpa mengirim apa pun dan tanpa menyimpan percakapan. Isi kolom "Model" untuk memakai model tertentu, dan "Bandingkan dengan model lain" untuk melihat dua model berdampingan pada pesan yang sama. Memakai stok katalog sungguhan; tiap percobaan memanggil AI.

**Ringkasan (`/wa-ai/ringkasan`, 7/14/30 hari).** Percakapan baru, pelanggan unik, pesan masuk vs dibalas bot, diserahkan ke admin, jadi beli, balasan ditahan pemeriksa; tabel asal chat dan persen jadi beli (nomor chat dicocokkan ke `Sale.buyerPhone`, hanya nota SETELAH chat pertama dan hanya yang nomornya tercatat); tabel budget yang ditanya vs stok tersedia per pita harga dengan penanda "banyak ditanya, stok kurang" (bahan pertimbangan kulak, bukan perintah); lima pertanyaan belum terjawab teratas.

**Follow-up otomatis lebih sopan (`lib/wa-ai-followup-rules.ts`, `/api/wa/follow-up-sweep`).** Hanya jam 09.00-20.00 WIB; maksimal 5 per sapuan; satu pelanggan satu follow-up per 72 jam lintas percakapan; berhenti dan percakapan ditutup bila pelanggan menolak ("sudah beli", "tidak jadi", "stop", "jangan hubungi lagi"; penolakan keras menandai `profile.noFollowUp` selamanya); isi follow-up melewati pemeriksa yang sama (tanpa harga/diskon karangan).

**Item 10 (deteksi balasan admin dari HP): BELUM dikerjakan, sengaja.** Field yang terdokumentasi dari webhook Fonnte hanya pengirim/pesan/nama/device/member/timestamp. Tanpa contoh payload pesan keluar yang sungguhan, menebak field berarti bot bisa diam atau menimpali admin secara salah. Langkah berikutnya: setelah ada satu chat nyata, baca `WaMessage.rawPayload` dan pastikan apakah Fonnte meneruskan pesan yang Anda ketik dari HP; bila ya, tandai sebagai `ADMIN_OUTBOUND` dan beri jeda diam beberapa jam.

**Pengujian.** `npm run test:wa-ai` 66 tes (CARI, KIRIM, PERIKSA, follow-up, ringkasan, nominal) + seluruh skenario integrasi di Postgres sementara (termasuk 3 gelembung beruntun, pemeriksa menolak dua kali tidak mengirim karangan, draf saran tersimpan tanpa terkirim, draf berharga karangan dibuang). OpenAI dan Fonnte ditiru. **Belum teruji:** model sungguhan (ketepatan PAHAM, kualitas pilihan 3 unit, gaya bahasa), tampilan halaman Coba Bot/Ringkasan/kotak saran di browser (butuh login), dan Telegram langsung (variabel belum terpasang).

**Saat deploy:** tanpa migration baru (hanya kode). Setelah deploy, buka `/wa-ai/coba` dan coba 5-10 pesan nyata sebelum menyalakan bot untuk pelanggan.
