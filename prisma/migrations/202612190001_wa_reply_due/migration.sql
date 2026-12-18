-- Jeda gabung gelembung chat WA: kapan bot boleh membalas. Aditif dan idempotent.
ALTER TABLE "WaConversation" ADD COLUMN IF NOT EXISTS "replyDueAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "WaConversation_replyDueAt_idx" ON "WaConversation"("replyDueAt");
