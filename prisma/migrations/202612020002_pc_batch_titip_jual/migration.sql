-- Batch PC titip jual: supplier ditagih saat barang terjual; sudahDibayar menyimpan total yang sudah disetor.
-- Aditif dan idempoten, aman dijalankan manual lebih dulu di produksi (kode lama mengabaikan kolom baru).
ALTER TABLE "PcBatch" ADD COLUMN IF NOT EXISTS "titipJual" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "PcBatch" ADD COLUMN IF NOT EXISTS "sudahDibayar" INTEGER NOT NULL DEFAULT 0;
