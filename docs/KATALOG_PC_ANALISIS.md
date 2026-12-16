# Analisis: Katalog PC (fscomp.id/pc) — 18 Nov 2026

Status: ANALISIS, belum ada yang dibangun. Arahan owner: laptop tetap memakai tautan sekarang (`fscomp.id/katalog`); PC punya tautan utama berbeda; di katalog laptop cukup ada penanda kecil bahwa PC juga ada, tanpa mengganggu pembeli laptop; katalog PC memuat PC beserta monitor dan sejenisnya; ada status second dan baru.

## 1. Data yang ada (database produksi, 18 Nov 2026)

- **Skala minat PC kecil.** Halaman Rakit PC hanya 28 kejadian dalam 30 hari, dibanding 1.447 tampilan halaman katalog (sekitar 2%). Draft Rakit PC yang tersimpan: 0. Penjualan: 348 baris laptop; PC hanya beberapa (set PC i5 gen 6 + monitor 24 inci Rp6,2 juta second; paket rakitan Ryzen 5 7500F + RTX 4060 Rp34,5 juta baru; monitor Samsung/LG 22 inci Rp1,2 juta). Konsekuensi: penanda di katalog laptop harus sangat halus.
- **Stok PC siap jual sekarang:** 1 unit (PC set + monitor 22 inci, Ryzen 5 PRO 4650G, 16 GB, SSD NVMe 128 GB + 500 GB, Rp5,7 juta, Wiradesa). 1 all-in-one Acer sudah terjual.
- **Rakit PC (builder) hidup:** 1 paket rekomendasi ("Standart Office", mulai Rp2,4 juta), komponen aktif: CPU 3, motherboard 3, RAM 2, storage 3, PSU 1, casing 1, cooler 1, **monitor 3**, aksesoris 1. Pre-order 5–7 hari, garansi rakitan 1 tahun (teks halaman).
- **Inventori non-laptop** (aksesoris 71, charger 12, SSD 10, RAM 4, dll.) belum punya harga jual di data (hanya harga modal), jadi belum bisa langsung jadi etalase.
- **Tidak ada kolom jenis produk maupun kondisi (second/baru)** di tabel `Unit`; PC set hanya bisa dikenali dari nama model ("PC SET ...", "ACER ALL-IN-ONE ...").

## 2. PC set atau PC only

| | PC set (CPU + monitor + keyboard/mouse) | PC only (tanpa monitor) |
|---|---|---|
| Pembeli | kantor kecil, sekolah, UMKM, rumahan | gamer, yang sudah punya monitor |
| Bukti di data | satu-satunya PC second yang laku (set + monitor 24") | muncul sebagai rakitan baru (RTX 4060) |
| Perbandingan harga | mudah, satu angka lengkap | pembeli membandingkan dengan harga komponen |

Rekomendasi: **PC set sebagai tampilan utama** (kartu "PC set, termasuk monitor"), **PC only sebagai opsi** ("tanpa monitor"), dan monitor ditawarkan terpisah. PC only paling sering lewat Rakit PC (baru).

## 3. Second dan baru

Perlu, dan wajib tampil jelas di tiap kartu ("Second" atau "Baru"), karena garansi dan kepercayaannya beda: monitor Samsung terjual dengan garansi resmi; laptop second memakai garansi toko (hardware 3 minggu, software 3 bulan). **Garansi PC dan monitor second belum dikonfirmasi owner**, jadi tiap kartu harus punya catatan garansi sendiri, bukan menyalin garansi laptop.

## 4. Struktur data yang disarankan

Tambah ke `Unit` (default tidak mengubah laptop yang ada): `productType` (LAPTOP, PC_SET, PC_ONLY, AIO, MONITOR), `condition` (SECOND, NEW), dan teks `includes` (isi paket). Monitor tunggal bisa memakai komponen monitor di Rakit PC (sudah punya harga jual dan status aktif) supaya tidak perlu fitur baru. Alternatif tanpa migrasi: mengenali lewat nama model, tapi rapuh.

## 5. Tampilan

- **Katalog laptop:** satu baris kecil di bawah kolom pencarian ("Cari PC lengkap dengan monitor? Lihat katalog PC"), tanpa banner, tidak masuk menu utama.
- **Katalog PC:** `fscomp.id/pc` → halaman di core; filter Semua, PC set, Monitor, Aksesoris; badge Second/Baru; tautan balik "Cari laptop? Katalog laptop"; tetap memuat tombol Rakit PC custom dan Chat admin supaya halaman tidak sepi saat stok tipis.
- **Pratinjau WhatsApp:** gambar khusus PC, pola yang sama seperti `fscomp.id/katalog` (middleware + halaman Open Graph).

## 6. Pertanyaan untuk owner

1. Garansi PC set second dan monitor second/baru: berapa lama, apa yang ditanggung.
2. Isi "PC set": monitor, keyboard, mouse, kabel? Berbeda per unit?
3. Stok PC second rutin atau sesekali? Kalau sesekali, halaman cukup "pesan lewat admin" plus Rakit PC.
4. PC baru: hanya rakitan sendiri, atau juga merek jadi?
5. Monitor: dijual second juga, atau baru saja?

## 7. Batch tersendiri untuk PC (usul owner, 18 Nov 2026)

Temuan: `BatchPSI` = satu pengiriman dari satu supplier (66 batch, penamaan `SUPPLIER-TANGGAL`), membawa tempo dan status pembayaran; rekap pembayaran (`lib/batch-payment-data.ts`), rekap terjual, retur, dan dashboard dihitung per batch. Dua PC yang ada saat ini sudah masing-masing di batch sendiri (`USER-2026-08-01` dari Ahmad Sahowi, `NISA-2026-10-06` dari Nisa Isol), terpisah dari batch laptop.

Rekomendasi: **ya, PC dibuat batch tersendiri**, bukan dicampur ke batch laptop.
- Alasan: batch laptop membawa angka khas laptop (`jumlahLaptopDatang`, jumlah charger, rasio retur, lama terjual). PC di dalamnya mengacaukan angka itu dan rekap pembayarannya.
- Tidak perlu sistem batch baru: pakai `BatchPSI` yang sama, tambah penanda `jenis` (LAPTOP bawaan, PC) supaya rekap, retur, dan dashboard bisa disaring per jenis. Tanpa penanda itu, pemisahan hanya lewat nama batch (rapuh).
- Pengecualian: kalau satu nota supplier memuat laptop dan PC sekaligus (satu transfer), tetap satu batch; rekap menampilkan subtotal per `productType` (kolom yang diusulkan di bagian 4).
- Monitor dan aksesoris: tidak lewat batch. Mereka sudah punya rekap sendiri di Inventori (supplier, nomor nota, tanggal beli, harga modal).
- PC tidak punya checklist QC laptop (baterai, dll.); status `VERIFIED` perlu diisi manual agar ikut terhitung di rekap pembayaran. Checklist QC khusus PC bisa menyusul bila stoknya mulai rutin.

## 8. KEPUTUSAN OWNER (18 Nov 2026): laptop dan PC dipisah; PC boleh campur dengan non-laptop lain

Alasan owner: pemasukan terbesar dari laptop, jadi laptop tidak boleh tercampur.

Dampak pada rancangan (menggantikan bagian 4 dan 7 yang mengusulkan kolom `productType` di `Unit` dan penanda jenis di batch):
- **Laptop tidak diubah sama sekali.** `BatchPSI` dan `Unit` tetap khusus laptop; rekap pembayaran, retur, terjual, dan dashboard laptop tidak tersentuh.
- **Semua non-laptop (PC set, PC only, all-in-one, monitor, aksesoris, printer, dll.) di satu sisi: Inventori.** `InventoryItem` sudah punya supplier, nomor nota, tanggal beli, garansi, status, dan harga modal. Yang perlu ditambah supaya bisa tampil di katalog: harga jual, kondisi (second/baru), isi paket (mis. "termasuk monitor 22 inci, keyboard, mouse"), foto, dan penanda "tampil di katalog PC".
- **Rekap non-laptop** dibaca per supplier dan nomor nota di Inventori, terpisah dari rekap batch laptop.
- **Katalog PC (`fscomp.id/pc`)** membaca dari item Inventori non-laptop yang ditandai tampil, bukan dari `Unit`. Katalog laptop tidak bersinggungan.
- **Yang perlu diputuskan:** nasib 1 PC set yang masih tercatat sebagai `Unit` (1-A6, batch `NISA-2026-10-06`, belum terjual) dan 1 all-in-one yang sudah terjual (batch `USER-2026-08-01`). Usul: PC set 1-A6 dipindah menjadi item Inventori non-laptop saat fitur ini jadi; all-in-one terjual dibiarkan sebagai riwayat.

## 9. STATUS IMPLEMENTASI (18 Nov 2026) — LIVE

- **Core** (`e07c099e`): halaman `core.fscomp.id/katalog/pc` (PC set dan rakitan, monitor, komponen satuan, aksesoris; badge Second/Baru dan Ready/Pre-order; tombol Tanya via WA per barang). Sumber data: `InventoryItem` yang dicentang "Tampilkan di katalog PC" (status Stok, harga jual > 0) + komponen dan paket Rakit PC yang sudah ada (19 barang saat peluncuran). Form Edit Inventori punya panel "Katalog PC" (jenis, kondisi, harga jual, isi paket, garansi, link foto, urutan). Kategori baru di Inventori: PC set, PC only, All-in-one, Monitor. Penanda satu baris "Butuh PC atau monitor juga? Lihat katalog PC" di bawah judul katalog laptop. Fesi tidak tampil di halaman PC.
- **Landing** (`7885bea`): `fscomp.id/pc` → katalog PC, pratinjau WhatsApp sendiri (`og-pc.jpg`). `fscomp.id/katalog` tetap laptop.
- **Migrasi** `202611180001_katalog_pc_inventori` (aditif, idempoten) dijalankan manual di produksi lebih dulu; cadangan database penuh: `~/db-pra-katalog-pc-20261118.sql.gz` di server toko.
- **PC set 1-A6 dipindah ke Inventori** sebagai item `cpcset6dc34f8cf9c76e8bc5` (PC set, Second, Rp5.700.000, isi paket "monitor 22 inci", foto dari unit). **Tidak dihapus dari sisi keuangan:** Unit 1-A6 dan batch `NISA-2026-10-06` (modal Rp4.400.000, status pembayaran belum jatuh tempo) tetap utuh agar tagihan supplier dan riwayat QC tidak hilang. Unit itu disembunyikan dari katalog laptop publik dan sitemap lewat aturan nama model "PC SET". Konsekuensi: di dalam sistem PC set tercatat dua kali (Unit dan Inventori); jangan dihitung ganda. Saat PC set terjual, tandai item Inventori sebagai Terjual dan selesaikan Unit 1-A6 (usul: setelah supplier NISA ISOL dibayar, Unit/batch itu diarsipkan).
- **Belum diisi owner:** garansi per barang (kolom kosong, tidak ditampilkan), isi paket lain (foto PC set menunjukkan keyboard, mouse, mousepad; belum dikonfirmasi ikut dijual), kondisi second/baru untuk komponen Rakit PC (nama "HARDDISK 2ND", "SSD 2ND" mengindikasikan second, tapi komponen Rakit PC belum punya kolom kondisi), foto barang lain.

## 10. ANALISIS (2 Des 2026): batch tersendiri untuk PC second, bisa dilihat seperti batch laptop

Permintaan owner: PC second punya batch sendiri supaya jelas kapan masuk dan bisa dilihat seperti laptop. Ini melanjutkan keputusan 18 Nov (laptop tidak boleh tercampur), bukan membatalkannya.

**Keadaan sekarang (dicek di produksi 2 Des 2026)**
- Hanya 1 PC aktif: PC set + monitor 22 inci (Nisa Isol), modal Rp4.400.000, jual Rp5.700.000, masuk 6 Okt 2026, **belum laku 57 hari** (median laptop laku 7 hari). Volume PC kecil dan sesekali.
- PC itu tercatat dua kali: `InventoryItem` (tampil di katalog PC) dan `Unit` 1-A6 di batch laptop `NISA-2026-10-06` (disembunyikan dari katalog laptop). Dari 70 `BatchPSI`, hanya 1 yang punya `InventoryItem`.
- `InventoryItem` sudah punya `batchId` opsional (form Inventori: "Datang dalam batch") dan halaman `/batch-psi` menampilkan barang non-laptop itu di bagian "Non-laptop dalam batch ini" (koreksi 2 Des: analisis awal salah menyebut tidak ada). Tapi barang itu menumpang di batch laptop: tempo dan status bayar ikut batch laptop, dan tidak ada daftar batch khusus PC.

**Tiga pilihan**
| | Cara | Dampak ke laptop | Usaha |
|---|---|---|---|
| A | Tambah kolom `jenis` (LAPTOP/PC) di `BatchPSI`, PC masuk daftar batch yang sama | **Menyentuh** dashboard, rekap pembayaran, retur, skor supplier: semuanya harus disaring per jenis. Berlawanan dengan aturan "laptop tidak tercampur" | Sedang, risiko tinggi |
| B (disarankan) | Model baru `PcBatch` + `InventoryItem.pcBatchId`; halaman `/batch-pc` sendiri | **Nol**: laptop tidak diubah | ±0,5–1 hari, migrasi aditif |
| C | Hanya tampilkan `InventoryItem` di halaman batch laptop lewat `batchId` yang sudah ada | Mencampur angka PC ke batch laptop, tempo dan status bayar tidak terpisah | Kecil, tapi tidak memenuhi tujuan |

**Rancangan B**
- `PcBatch`: `nomorBatch` (unik, pola `SUPPLIER-TANGGAL` seperti laptop), `supplier`, `tanggalMasuk`, `tanggalTempo`, `statusPembayaran` (pakai enum `PaymentStatus` yang sudah ada), `catatan`.
- Halaman `/batch-pc`: daftar kartu mirip batch laptop (supplier, tanggal masuk, jumlah barang, total modal, terjual/stok, umur stok, status bayar) dan detail batch (daftar barang, laba per barang, rekap pembayaran). Submenu "Batch PC" di bawah Batch.
- Form Inventori: pilih batch PC (menggantikan pilihan batch laptop untuk non-laptop); satu nota boleh memuat banyak barang (PC + monitor + aksesoris).
- Tanpa QC laptop; status stok/terjual cukup dari `InventoryItem.status`.

**Perlu diputuskan owner sebelum dikerjakan**
1. Setuju pilihan B (model batch PC terpisah)?
2. Nasib Unit 1-A6 + batch laptop `NISA-2026-10-06` (modal Rp4,4 jt, tagihan "belum jatuh tempo" masih ikut rekap laptop): usul dipindah ke `PcBatch` dan batch laptop lamanya dihapus setelah tempo/status bayarnya disalin, supaya tidak dihitung ganda. Ini mengubah rekap laptop sebanyak satu batch.
3. Satu nota sering memuat laptop dan PC sekaligus, atau terpisah? Kalau sering campur, perlu cara menautkan dua batch ke satu tagihan.
4. Tempo/status bayar PC perlu dicatat seperti laptop, atau cukup tanggal masuk dan modal?

## 11. KEPUTUSAN OWNER dan IMPLEMENTASI (2 Des 2026): Batch PC terpisah

Keputusan owner: (1) setuju pilihan B (model batch PC terpisah); (2) PC set 1-A6 dan batch laptop `NISA-2026-10-06` dipindah ke batch PC; (3) nota PC dan laptop terpisah; (4) tempo dan status bayar PC dicatat seperti laptop.

Yang dibangun:
- Model `PcBatch` (`nomorBatch` unik, `supplier`, `tanggalMasuk`, `tanggalTempo`, `statusPembayaran` memakai enum `PaymentStatus`, `catatan`) dan kolom `InventoryItem.pcBatchId` (opsional, SET NULL). Migrasi `202612020001_batch_pc` aditif dan idempoten; dijalankan manual di produksi lebih dulu (cadangan `~/db-pra-batch-pc-20261202.sql.gz` di server toko), baru kode dideploy.
- Halaman `/batch-pc` (daftar kartu seperti batch laptop: supplier, masuk, tempo, jumlah barang, stok, modal, umur stok, status bayar), `/batch-pc/new`, `/batch-pc/[id]/edit`. Menu "Batch PC" di bawah "Batch". Nomor batch boleh kosong (otomatis `SUPPLIER-TAHUN-BULAN-TANGGAL`).
- Tombol "Tambah Barang" di batch membuka Inventori dengan formulir terisi (kategori PC set, supplier, tanggal masuk). Formulir tambah dan edit Inventori punya pilihan "Batch PC"; pilihan batch laptop tetap ada (untuk barang yang datang bersama kiriman laptop).
- Batch hanya bisa dihapus (admin, konfirmasi username) bila kosong; barang tidak pernah ikut terhapus.
- Pengingat tempo (2 Des 2026): panel "Tempo pembayaran Batch PC" di dashboard muncul bila ada batch PC yang belum Lunas dan sudah lewat tempo atau tempo dalam 7 hari; dihitung dari tanggal tempo (zona WIB), bukan dari status manual. Ada tombol salin teks WhatsApp. Alert n8n (`nearDuePcBatches`) dan alat AI `get_batch_status` ikut memuat Batch PC. Dashboard laptop sendiri belum punya panel tempo; pengingat laptop hanya lewat status manual di alert n8n.
- Rekap pembayaran (2 Des 2026): `/batch-pc/[id]/payment` (admin saja, bisa dicetak/PDF): total modal, barang dibayar, barang ditahan (rusak/problem, hilang, retur), stok/terjual, dan "Perlu ditransfer" (berubah jadi "Sudah dibayar" bila Lunas). Tombol Rekap Pembayaran ada di kartu batch.
- Catatan: batch yang tempo-nya sama dengan tanggal masuk (pembelian tunai) tetap muncul sebagai lewat tempo sampai statusnya diubah ke Lunas lewat Edit Batch.
- Titip jual (2 Des 2026, setelah owner menyebut batch Nisa Isol titip jual): `PcBatch.titipJual` dan `PcBatch.sudahDibayar` (migrasi `202612020002_pc_batch_titip_jual`). Batch titip jual tidak punya tempo tanggal (tanggal tempo diisi sama dengan tanggal masuk sebagai penanda); yang ditagih hanya modal barang yang sudah terjual dikurangi `sudahDibayar`, barang belum terjual belum menjadi kewajiban. Pengingat dashboard untuk batch titip jual muncul hanya bila ada barang terjual yang belum disetor; batch biasa tetap dari tanggal tempo. Kolom "Sudah dibayar" (Rp) ada di Edit Batch dan memotong sisa tagihan di rekap dan pengingat (batch biasa yang nominalnya sudah dibayar penuh tidak lagi diingatkan walau statusnya belum Lunas). Logika diuji dengan 10 kasus data contoh.
