-- Pusat Pengetahuan bot WA + pertanyaan belum terjawab. Aditif dan idempoten.
CREATE TABLE IF NOT EXISTS "WaAiKnowledge" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "triggers" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "validFrom" TIMESTAMP(3),
    "validUntil" TIMESTAMP(3),
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "WaAiKnowledge_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "WaAiKnowledge_status_category_idx" ON "WaAiKnowledge"("status", "category");

CREATE TABLE IF NOT EXISTS "WaAiUnanswered" (
    "id" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "questionKey" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "conversationId" TEXT,
    "resolvedKnowledgeId" TEXT,
    "firstAskedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastAskedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WaAiUnanswered_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "WaAiUnanswered_questionKey_key" ON "WaAiUnanswered"("questionKey");
CREATE INDEX IF NOT EXISTS "WaAiUnanswered_status_lastAskedAt_idx" ON "WaAiUnanswered"("status", "lastAskedAt");
