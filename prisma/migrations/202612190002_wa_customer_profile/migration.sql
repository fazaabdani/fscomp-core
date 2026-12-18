-- Profil kebutuhan pelanggan WA dan asal chat pertama. Aditif dan idempotent.
ALTER TABLE "WaCustomer" ADD COLUMN IF NOT EXISTS "profile" JSONB;
ALTER TABLE "WaCustomer" ADD COLUMN IF NOT EXISTS "leadSource" TEXT;
ALTER TABLE "WaCustomer" ADD COLUMN IF NOT EXISTS "leadSourceNote" TEXT;
CREATE INDEX IF NOT EXISTS "WaCustomer_leadSource_idx" ON "WaCustomer"("leadSource");
