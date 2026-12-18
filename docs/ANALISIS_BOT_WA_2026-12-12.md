# Analisis Bot WhatsApp FS Comp (12 Des 2026)

Tujuan dari Faza: balasan natural seperti admin, mengarahkan ke stok yang sesuai dan beberapa pilihan terbaik, mudah dipakai, cocok dengan cara kerja FS Comp.

**Dasar analisis:** kode dan dokumen di repo, plus tes lokal fungsi policy. **Belum dicek:** server produksi, isi persona yang tersimpan di database, percakapan nyata, dan apakah bot sedang menyala.

## Kesimpulan

Rangkanya sudah ada (terima pesan, balas dengan stok, serah ke admin, follow-up). Yang belum ada adalah tiga hal yang membuatnya terasa seperti admin: **tahu kapan diam, memilih stok yang pas, dan mengingat kebutuhan pelanggan**. Mengubah persona saja tidak akan menutup ketiganya.

## A. Yang membuat bot terasa aneh

| # | Temuan | Dampak | Bukti |
|---|---|---|---|
| A1 | Setelah diserahkan ke admin, tiap pesan dibalas template yang sama. Juga setelah "Ambil Alih", dan ke pelanggan VIP / Admin only | Spam, admin tertimpa | `wa-ai-orchestrator.ts` `responseDraft()` |
| A2 | Pertanyaan paling umum sebelum beli langsung mengunci bot: "garansinya berapa lama", "bisa transfer", "bisa nego" | Calon pembeli mentok di awal | Tes lokal: ketiganya `WAITING_ADMIN` |
| A3 | Kata kunci tanpa batas kata: "kurang lebih" = nego, "internetan" = nego, "specs" = minta admin, "lagi" = laptop rusak | Salah arah | Tes lokal |
| A4 | Tiap gelembung chat dibalas sendiri. Pelanggan kirim 3 pesan pendek, bot kirim 3 balasan | Ciri bot paling kentara | Webhook memproses per pesan, tanpa jeda gabung |
| A5 | Balasan admin dari HP tidak tercatat. Bot tidak tahu admin sudah menjawab atau menjanjikan apa | Menimpali, jawaban bertentangan | Webhook hanya menerima pesan masuk |
| A6 | Ahad dianggap buka (08.00-21.00 tiap hari). Menurut catatan profil, toko libur Ahad | Bisa menyuruh orang datang saat tutup | Tes lokal. **Faza perlu konfirmasi jam** |
| A7 | Di luar jam hanya template, padahal setelan `active_24_hours` = true (tidak dibaca) | Lead malam tidak terlayani | `orchestrator` tidak meneruskan `settings` |
| A8 | Foto / voice note tanpa teks tidak diproses | Pelanggan merasa diabaikan | `parseFonnteInboundWebhook` |

## B. Kenapa belum mengarahkan ke stok yang pas

| # | Temuan | Dampak |
|---|---|---|
| B1 | Stok tidak disaring menurut budget atau kebutuhan. Seluruh daftar dikirim ke AI untuk dipilih sendiri | Rekomendasi tidak konsisten |
| B2 | AI hanya menerima maksimal **20** unit (kode meminta 30, dipotong jadi 20), Wiradesa didahulukan | Saat stok siap jual lewat 20, unit Kajen bisa tidak pernah ditawarkan. Per 11 Des stok siap jual 17 |
| B3 | Data yang dikirim: model, prosesor, RAM, SSD, harga, lokasi, kesehatan baterai/SSD. **Tidak ada** ukuran layar, touchscreen, foto, link | "14 inch ada?" "yang touchscreen?" "ada fotonya?" tidak bisa dijawab |
| B4 | Info toko (alamat, jam, garansi, bonus, cara bayar) tidak ada di aturan kode. Mungkin ada di persona database, belum dicek | Risiko mengarang atau mengelak |
| B5 | Kebutuhan pelanggan tidak disimpan. AI hanya melihat 10 pesan terakhir | Bertanya budget berulang |
| B6 | Lead score ditimpa tiap pesan. "Oke siap kak" setelah tanya stok membuatnya turun ke COLD | Prioritas dan jadwal follow-up salah |
| B7 | Follow-up hanya sekali seumur percakapan, bisa terkirim tengah malam, dan tidak mengecek apakah unit yang dibahas sudah laku | Menawarkan barang yang sudah tidak ada |

## C. Kenapa belum mudah dipakai

- Admin harus membuka dashboard dan menekan tombol agar bot diam. Seharusnya cukup membalas dari HP seperti biasa.
- Tabel 7 kolom dengan istilah teknis (Waiting admin, takeover, policy, risk), tanpa tampilan chat lengkap.
- Pesan dari AI ditampilkan dengan label "Customer" (`app/wa-ai/page.tsx`, `senderName` kosong).
- Tidak ada tempat mencoba bot tanpa mengirim WhatsApp sungguhan.
- Notifikasi Telegram berisi istilah mentah (`Intent: NEGOTIATION`) tanpa link untuk membuka chat.

## D. Rancangan yang disarankan

### D1. Pembagian kerja: kode memilih, AI menyusun kalimat

```
pesan masuk (ditunggu ±20 detik agar gelembung tergabung)
 -> AI membaca kebutuhan: budget, pemakaian, layar, lokasi, pertanyaan
 -> KODE menyaring dan mengurutkan stok, memilih maksimal 3
 -> AI menulis balasan seperti admin hanya dari 3 unit itu
 -> KODE memeriksa: harga dan model di balasan harus ada di data
```

Ini menggantikan tebak kata kunci dengan pembacaan makna, dan membuat pilihan stok bisa diperiksa.

### D2. Tiga pilihan, bukan daftar panjang

| Pilihan | Aturan |
|---|---|
| **Paling pas** | Cocok kebutuhan, harga sedekat mungkin di bawah budget |
| **Lebih hemat** | Cukup untuk kebutuhan, harga lebih rendah |
| **Naik sedikit** | Maksimal ±15% di atas budget, hanya kalau ada kelebihan nyata |

Urutan bila setara: kesehatan baterai/SSD, lalu unit yang paling lama di stok. Margin boleh dipakai sebagai pemecah urutan **di dalam kode**; harga modal tidak pernah dikirim ke AI. Unit kembar ditawarkan sebagai satu pilihan.

Kebutuhan belum jelas: tanya **satu** hal saja ("Buat dipakai apa kak?"), jangan formulir.

### D3. Kapan bot diam, kapan menyerahkan

| Situasi | Sikap bot |
|---|---|
| Garansi, cara bayar, alamat, jam | **Dijawab sendiri** dari isian "Info Toko" |
| Nego | Jawab sopan sesuai aturan Faza, sekali; kalau ngotot, serahkan |
| Mau bayar/booking, komplain, klaim garansi, minta admin | Satu pesan jembatan, **lalu diam total** |
| Admin membalas dari HP | Diam otomatis, aktif lagi setelah mis. 6 jam sepi |
| VIP, reseller (mis. Arif), pelanggan lama | Diam total |

### D4. Gaya bicara

- Pendek, 1-3 baris per balasan, satu pertanyaan per balasan.
- Sapaan "Kak" sampai diketahui; tanpa emoji berlebihan; tidak mengulang salam.
- Jeda beberapa detik sebelum membalas.
- Sumber gaya: **contoh chat admin asli**, bukan deskripsi "ramah dan santai". Ini pengungkit natural paling besar.
- Kalau ditanya "ini bot?", jawab jujur bahwa balasan dibantu otomatis dan admin bisa mengambil alih.

Contoh target (unit dan harga **rekaan**):

> Pelanggan: kak ada laptop 4 jutaan
> Pelanggan: buat kuliah
> Bot: Ada Kak. Buat kuliah, yang paling pas ThinkPad X280 i5 8/256, 3,9 jt, unit di Wiradesa. Kalau mau layar lebih lega ada Latitude 14" 4,4 jt di Kajen. Lebih sering dibawa-bawa atau dipakai di rumah?

### D5. Cara pakai sehari-hari

- **Admin:** balas WA seperti biasa. Tidak perlu membuka dashboard.
- **Notifikasi:** satu pesan berbahasa biasa ("Bu Ani mau ambil X280, tanya cara bayar") plus link `wa.me`, ke Ludfy (Wiradesa) atau Irkham (Kajen) sesuai lokasi unit.
- **Faza:** ringkasan mingguan: chat masuk, dijawab bot, diserahkan, jadi beli, budget yang paling sering ditanya tapi stoknya kosong. Poin terakhir berguna untuk kulak.
- **Dashboard:** tiga daftar saja (Perlu dibalas, Ditangani bot, Selesai), halaman "Coba Bot", dan isian "Info Toko".

## E. Urutan pengerjaan

| Tahap | Isi | Selesai bila |
|---|---|---|
| 1. Hentikan yang mengganggu | A1, A2, A3, A6, isian Info Toko | Tes chat contoh: tidak ada balasan ganda, tidak terkunci salah |
| 2. Stok yang pas | D1, D2, B1-B5, halaman Coba Bot | Faza mencoba 20 skenario dan setuju pilihannya |
| 3. Natural | Gabung gelembung, contoh chat asli, deteksi balasan admin | Admin tidak tertimpa selama uji |
| 4. Uji terbatas | Nomor pribadi/uji, pantau seminggu | Angka ringkasan masuk akal |
| 5. Nomor toko | Pindah setelah tahap 4 | |

## F. Risiko dan hal yang harus dipastikan

- **Deteksi balasan admin (A5):** belum dipastikan Fonnte mengirim pesan yang diketik dari HP ke webhook. Kalau tidak bisa, pilihannya tombol "Ambil Alih" di Telegram, atau WhatsApp Cloud API resmi mode coexistence (perlu dicek syaratnya).
- **Blokir nomor:** Fonnte bukan jalur resmi. Pertimbangkan sebelum memakai nomor iklan.
- **Data pelanggan** dikirim ke OpenAI untuk menyusun balasan.
- **Contoh chat asli** perlu disamarkan (nama dan nomor) sebelum dipakai.

## G. Yang dibutuhkan dari Faza

1. 10-20 contoh chat admin yang dianggap bagus (termasuk nego dan yang jadi beli).
2. Info Toko: jam buka dan hari libur, alamat dua cabang, garansi, bonus, cara bayar, aturan nego, bisa kirim atau tidak.
3. Nomor mana yang dipakai bot sekarang dan nanti.

## H. Arsitektur target (ditambahkan 19 Des 2026)

**Keputusan: bukan agent bebas.** Bot jual-beli yang bicara atas nama toko butuh jawaban yang bisa diperiksa (harga, stok, janji). Agent otonom (AI memutuskan sendiri langkah dan alatnya) lebih lambat, lebih mahal, dan jawabannya sulit diuji. Yang dipakai: **alur tetap yang dijaga kode, dengan dua langkah AI**, dan alat baca-saja hanya ditambahkan nanti kalau terbukti perlu.

```
pesan masuk
  1. TERIMA   dedupe -> simpan -> tunggu ±20 dtk (gabung gelembung; ada pesan baru = batalkan)
  2. GERBANG  (kode) AI mati? admin sudah balas? VIP/reseller? rate limit? jam buka?
  3. PAHAM    (AI, murah, keluaran JSON) topik, kebutuhan (budget, pemakaian, layar, merek),
              butuh manusia?, suasana hati. Digabung dengan profil pelanggan tersimpan.
  4. PUTUSKAN (kode) serahkan ke admin / jawab info toko / tawarkan stok / tanya satu hal
  5. CARI     (kode) saring stok menurut kebutuhan, pilih maksimal 3: pas, hemat, naik sedikit
  6. TULIS    (AI) hanya dari fakta langkah 5 + Info Toko + riwayat + gaya Faza, 1-3 gelembung
  7. PERIKSA  (kode) harga, model, lokasi di balasan harus ada di fakta; tanpa janji stok pasti;
              gagal -> tulis ulang sekali -> template aman / serahkan admin
  8. KIRIM    gelembung dipisah, jeda mengetik seperti manusia, catat
  9. BELAJAR  semua tercatat; admin menandai balasan bagus/jelek; jadi set tes
```

Kenapa ini lebih natural daripada sekarang:
- **Paham dulu, baru jawab** (langkah 3) menggantikan tebak kata kunci.
- **Kode memilih stok, AI hanya menyusun kalimat** (5-6): pilihan konsisten, dan harga modal/margin tidak pernah sampai ke AI.
- **Pemeriksa** (7) membuat salah harga/unit tertangkap sebelum terkirim, termasuk bila pelanggan mencoba menyuruh bot mengabaikan aturan.
- **Gabung gelembung + jeda** (1, 8) menghilangkan ciri bot paling kentara.
- **Ingatan pelanggan:** kebutuhan, unit yang pernah ditawarkan, keberatan, dan apakah nomor itu pernah beli (data nota menyimpan `buyerPhone`) dipakai di langkah 3 dan 6.

**Mode saran untuk kasus berisiko (nego, komplain):** bot tidak membalas, tapi menyiapkan draf balasan dan mengirimnya ke Telegram dengan tombol kirim. Admin cukup satu ketuk.

**Kapan alat ditambahkan (baru setelah alur di atas stabil):** langkah 6 boleh memanggil alat baca-saja `cari_stok(filter)`, `detail_unit(id)`, maksimal 3 panggilan, tanpa kemampuan menulis/mengirim apa pun. Hanya untuk kasus seperti "bandingkan dua unit" atau "cari yang mirip itu".

**Ukuran waktu:** jeda gabung ±20 dtk + dua panggilan AI (±5 dtk) + jeda mengetik: balasan tiba 30-40 detik setelah pesan terakhir, wajar untuk admin manusia.

**Uji sebelum dipercaya:** halaman "Coba Bot" + set 30-50 chat contoh (dari chat admin asli yang disamarkan). Setiap perubahan prompt atau model dijalankan ulang di set itu. Model AI dipilih dengan membandingkan dua model pada set yang sama, bukan menebak.

**Urutan bangun:** (1) gabung gelembung + jeda + ingatan pelanggan, (2) langkah PAHAM, (3) langkah CARI 3 pilihan, (4) PERIKSA + Coba Bot + set tes, (5) mode saran Telegram, (6) deteksi balasan admin dari HP, (7) alat baca-saja bila perlu.

## I. Daftar bangunan dan Pusat Pengetahuan (ditambahkan 19 Des 2026)

**Kondisi pengetahuan bot sekarang:** hanya dua kotak teks di `/wa-ai` (Gaya bicara `ai_sales_persona_prompt`, Info Toko `store_info`, tabel `WaAiSetting`) plus stok dari katalog. Tidak ada daftar tanya-jawab, aturan per topik, atau catatan "jangan bilang ini".

**Pusat Pengetahuan (baru), tabel `WaAiKnowledge`:** satu entri = satu fakta/aturan yang bisa dijawab bot.
- Kolom: judul, kategori (jam/lokasi, garansi, bayar, kirim, nego, servis+biaya, rakit, retur, promo, lain), isi jawaban resmi, kata pemicu contoh, `berlaku` (tanggal mulai/akhir untuk promo), status (draf/aktif), pengubah terakhir.
- Bot hanya boleh menyebut fakta dari entri aktif; selain itu menjawab "saya tanyakan admin dulu" dan mencatatnya sebagai **pertanyaan belum terjawab**.
- Halaman "Belum Terjawab": daftar pertanyaan yang bot tidak tahu, satu ketuk jadikan entri pengetahuan baru. Ini cara pengetahuan tumbuh dari chat asli, bukan ditulis dari nol.
- Aturan nego: bukan teks bebas, tapi angka (batas diskon per kategori, siapa yang boleh memutuskan).
- Sumber kebenaran harga/stok tetap katalog, bukan Pusat Pengetahuan.

**Daftar bangunan (urut kerja):**
1. Tangkap pesan: antrean + jeda gabung gelembung + sapuan menit (endpoint baru `/api/wa/sweep`).
2. Profil pelanggan: kebutuhan, budget, unit yang sudah ditawarkan, keberatan, pernah beli (dari `buyerPhone` di nota).
3. PAHAM (AI kecil, keluaran JSON): topik, kebutuhan, perlu manusia, nada pelanggan.
4. Pusat Pengetahuan + "Belum Terjawab".
5. CARI: penyaring stok per budget/pemakaian/layar/merek, pilih 3 (pas, hemat, naik sedikit); data stok ditambah ukuran layar, touchscreen, foto.
6. TULIS (AI): hanya fakta terpilih + gaya Faza; 1-3 gelembung.
7. PERIKSA: angka/model/lokasi di balasan cocok dengan fakta, tanpa janji stok pasti, tanpa nama/nomor pelanggan ke AI.
8. KIRIM: gelembung terpisah, jeda mengetik, jam senyap.
9. Mode saran Telegram (nego/komplain/bayar): draf + tombol kirim di halaman login Core.
10. Deteksi balasan admin dari HP (bergantung Fonnte) + kunci otomatis lepas.
11. Coba Bot + set tes 30-50 chat + perbandingan model; variabel model terpisah untuk bot WA.
12. Papan ukur mingguan: chat, dijawab bot, diserahkan, jadi beli, budget laku tapi stok kosong, pertanyaan belum terjawab.
13. Follow-up diperbaiki: jam senyap, satu kali per pelanggan per 3 hari, berhenti bila pelanggan menolak.

**Batas "100 persen":** tidak ada bot yang benar 100%. Yang bisa dijamin: harga/stok tidak pernah dikarang (diperiksa kode), hal berisiko tidak dijawab sendiri, dan setiap kesalahan tercatat sehingga set tes bertambah.

## J. Tinjauan kelas dunia untuk marketing (ditambahkan 19 Des 2026)

**Kesimpulan:** rancangan H/I kuat di mesin balas (paham, pilih stok, tulis, periksa) tapi belum sistem marketing. Bot WA marketing kelas atas punya tiga lapis: Percakapan (balas), Pertumbuhan (dapat, rawat, ulang pelanggan), Kendali (mudah dipakai pemilik). Lapis 2 dan 3 belum ada di rancangan.

**Celah dibanding praktik terbaik:**
1. Sumber lead: chat dari iklan Meta/Click-to-WhatsApp, Instagram, TikTok, Google Maps, langsung. Tanpa ini tidak tahu iklan mana yang menghasilkan penjualan. (Kasir sudah punya "asal pembeli Iklan Meta", commit c1b5e2d5: sambungkan ke chat.)
2. Tahap pelanggan (corong): baru, tanya, dikasih pilihan, mau datang, sudah datang, beli, pasca-beli, tidur. Tiap tahap punya tindak lanjut sendiri.
3. Tujuan akhir toko fisik: bot mengejar KUNJUNGAN (janji datang + pengingat), bukan sekadar membalas.
4. Pasca-beli: terima kasih, petunjuk garansi, minta ulasan Google (saat puas), tawaran referral, pengingat servis berkala.
5. Hidupkan ulang pelanggan tidur: "budget kemarin 4 jt, ada unit baru masuk" otomatis ke yang cocok, dengan izin dan batas frekuensi.
6. Penghentian: kata "stop/jangan hubungi" langsung menghentikan pesan promosi.
7. Kesehatan nomor: Fonnte tidak resmi; broadcast massal berisiko blokir. Pesan promosi hanya ke pelanggan yang pernah chat, batas harian, jeda acak. Jalur resmi (WhatsApp Cloud API) untuk template, tombol, katalog bila volume naik.
8. Eksperimen: bandingkan dua gaya sapaan/follow-up pada set tes dan pada hasil nyata.
9. Ukuran bisnis: waktu respon pertama, chat jadi kunjungan, kunjungan jadi beli, biaya per pembeli per sumber iklan.

**Mudah dipakai (syarat Faza):** satu layar "Hari Ini": Perlu Anda (nego/bayar/komplain, tiap kartu draf siap + tombol Kirim/Ubah/Tolak), Mau Datang Hari Ini, Hangat Belum Dijawab. Sisanya otomatis. Pengaturan memakai tombol pilihan dan isian pendek, bukan prompt panjang. Bot baru "berlatih" 1-2 minggu dalam mode saran (semua balasan disetujui Faza dulu), lalu otomatis penuh untuk topik yang sudah hampir selalu disetujui tanpa edit.
