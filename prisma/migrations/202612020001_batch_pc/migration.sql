-- Batch PC: kiriman PC second / monitor / non-laptop dari satu nota supplier, terpisah dari BatchPSI (laptop).
-- Aditif dan idempoten (IF NOT EXISTS), supaya aman dijalankan manual lebih dulu di produksi
-- (kode lama mengabaikan kolom/tabel baru) lalu dijalankan lagi oleh `prisma migrate deploy`.
CREATE TABLE IF NOT EXISTS "PcBatch" (
  "id" TEXT NOT NULL,
  "nomorBatch" TEXT NOT NULL,
  "supplier" TEXT NOT NULL,
  "tanggalMasuk" TIMESTAMP(3) NOT NULL,
  "tanggalTempo" TIMESTAMP(3) NOT NULL,
  "statusPembayaran" "PaymentStatus" NOT NULL DEFAULT 'BELUM_JATUH_TEMPO',
  "catatan" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PcBatch_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PcBatch_nomorBatch_key" ON "PcBatch"("nomorBatch");
CREATE INDEX IF NOT EXISTS "PcBatch_tanggalMasuk_idx" ON "PcBatch"("tanggalMasuk");

ALTER TABLE "InventoryItem" ADD COLUMN IF NOT EXISTS "pcBatchId" TEXT;
CREATE INDEX IF NOT EXISTS "InventoryItem_pcBatchId_idx" ON "InventoryItem"("pcBatchId");
DO $$ BEGIN
  ALTER TABLE "InventoryItem" ADD CONSTRAINT "InventoryItem_pcBatchId_fkey" FOREIGN KEY ("pcBatchId") REFERENCES "PcBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
