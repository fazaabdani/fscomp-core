import { prisma } from "./prisma";
import {
  findSimilarQuestionKey,
  normalizeQuestionKey,
  sanitizeUnansweredQuestion,
  selectKnowledgeForPrompt,
  type KnowledgeSelection,
  type WaKnowledgeEntry
} from "./wa-ai-knowledge";

/**
 * Entri pengetahuan yang dipakai di prompt penulis. Gagal baca database TIDAK boleh menggagalkan
 * balasan: kembali kosong, bot memakai INFO_TOKO saja.
 */
export async function loadKnowledgeForPrompt(queryText: string, now = new Date()): Promise<KnowledgeSelection> {
  try {
    const rows = await prisma.waAiKnowledge.findMany({
      where: { status: "ACTIVE" },
      select: { id: true, title: true, category: true, answer: true, triggers: true, status: true, validFrom: true, validUntil: true },
      take: 300
    });
    return selectKnowledgeForPrompt(rows as WaKnowledgeEntry[], queryText, now);
  } catch {
    return { text: "", usedIds: [], matchedIds: [], skipped: 0 };
  }
}

/**
 * Catat pertanyaan fakta toko yang tidak bisa dijawab bot. Pertanyaan serupa digabung (count naik).
 * Yang sudah RESOLVED lalu ditanyakan lagi dibuka kembali (berarti jawabannya belum menjangkau).
 * Yang di-IGNORED tidak dibuka lagi. Tidak pernah melempar error.
 */
export async function recordUnansweredQuestion(input: { question: unknown; conversationId?: string | null }): Promise<void> {
  const question = sanitizeUnansweredQuestion(input.question);
  if (!question) return;
  const questionKey = normalizeQuestionKey(question);
  if (questionKey.length < 4) return;
  const now = new Date();
  try {
    let existing = await prisma.waAiUnanswered.findUnique({ where: { questionKey } });
    if (!existing) {
      // Maksud sama, kalimat beda: gabungkan ke pertanyaan terbuka/diabaikan/selesai yang paling mirip.
      const recent = await prisma.waAiUnanswered.findMany({
        select: { id: true, questionKey: true },
        orderBy: { lastAskedAt: "desc" },
        take: 200
      });
      const similarKey = findSimilarQuestionKey(questionKey, recent.map((row) => row.questionKey));
      if (similarKey) existing = await prisma.waAiUnanswered.findUnique({ where: { questionKey: similarKey } });
    }
    if (existing) {
      await prisma.waAiUnanswered.update({
        where: { id: existing.id },
        data: {
          count: { increment: 1 },
          lastAskedAt: now,
          conversationId: input.conversationId ?? existing.conversationId,
          ...(existing.status === "RESOLVED" ? { status: "OPEN" } : {})
        }
      });
      return;
    }
    await prisma.waAiUnanswered.create({
      data: { question, questionKey, conversationId: input.conversationId ?? null, firstAskedAt: now, lastAskedAt: now }
    });
  } catch {
    // balapan unique atau database sibuk: pencatatan ini opsional, jangan ganggu balasan
  }
}
