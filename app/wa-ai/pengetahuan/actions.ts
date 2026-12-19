"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { entityId, formValues, z } from "@/lib/form-validation";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/session";
import { knowledgeCategoryIds, knowledgeStatusValues, parseTriggers } from "@/lib/wa-ai-knowledge";

const base = "/wa-ai/pengetahuan";

const dateField = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional()
  .or(z.literal(""));

const knowledgeSchema = z.object({
  title: z.string().trim().min(3).max(80),
  category: z.string().refine((value) => knowledgeCategoryIds.includes(value)),
  answer: z.string().trim().min(3).max(1200),
  triggers: z.string().trim().max(400).optional(),
  status: z.enum(knowledgeStatusValues).optional(),
  validFrom: dateField,
  validUntil: dateField
});

/** Tanggal input = hari WIB: mulai 00:00, akhir 23:59:59 (supaya promo "sampai 31 Des" berlaku seharian). */
function wibDate(value: string | undefined, endOfDay: boolean) {
  if (!value) return null;
  const date = new Date(`${value}T${endOfDay ? "23:59:59" : "00:00:00"}+07:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function parseKnowledgeForm(formData: FormData) {
  const parsed = knowledgeSchema.safeParse(formValues(formData));
  if (!parsed.success) return null;
  const validFrom = wibDate(parsed.data.validFrom, false);
  const validUntil = wibDate(parsed.data.validUntil, true);
  if (validFrom && validUntil && validFrom.getTime() > validUntil.getTime()) return null;
  return {
    title: parsed.data.title,
    category: parsed.data.category,
    answer: parsed.data.answer,
    triggers: parseTriggers(parsed.data.triggers ?? ""),
    status: parsed.data.status ?? "ACTIVE",
    validFrom,
    validUntil
  };
}

async function logKnowledgeEvent(action: string, username: string, payload: Record<string, unknown>) {
  await prisma.waAiEventLog.create({
    data: { eventType: "ADMIN_KNOWLEDGE_UPDATE", status: "INFO", reason: `${action}_by_${username}`, payload: payload as never }
  });
}

export async function createKnowledgeAction(formData: FormData) {
  const user = await requireRole(["admin", "sales"]);
  const data = parseKnowledgeForm(formData);
  if (!data) redirect(`${base}?error=invalid-input`);

  const created = await prisma.waAiKnowledge.create({ data: { ...data, updatedBy: user.username } });
  await logKnowledgeEvent("create", user.username, { id: created.id, title: created.title, category: created.category });
  revalidatePath(base);
  redirect(`${base}?success=created`);
}

export async function updateKnowledgeAction(id: string, formData: FormData) {
  const user = await requireRole(["admin", "sales"]);
  const data = parseKnowledgeForm(formData);
  if (!entityId.safeParse(id).success || !data) redirect(`${base}?error=invalid-input`);

  const previous = await prisma.waAiKnowledge.findUnique({ where: { id } });
  if (!previous) redirect(`${base}?error=not-found`);

  await prisma.waAiKnowledge.update({ where: { id }, data: { ...data, updatedBy: user.username } });
  await logKnowledgeEvent("update", user.username, {
    id,
    previous: { title: previous.title, answer: previous.answer, status: previous.status },
    next: { title: data.title, answer: data.answer, status: data.status }
  });
  revalidatePath(base);
  redirect(`${base}?success=updated`);
}

export async function setKnowledgeStatusAction(id: string, status: "ACTIVE" | "DRAFT") {
  const user = await requireRole(["admin", "sales"]);
  if (!entityId.safeParse(id).success || !(knowledgeStatusValues as readonly string[]).includes(status)) {
    redirect(`${base}?error=invalid-input`);
  }
  const existing = await prisma.waAiKnowledge.findUnique({ where: { id }, select: { id: true } });
  if (!existing) redirect(`${base}?error=not-found`);

  await prisma.waAiKnowledge.update({ where: { id }, data: { status, updatedBy: user.username } });
  await logKnowledgeEvent("status", user.username, { id, status });
  revalidatePath(base);
  redirect(`${base}?success=${status === "ACTIVE" ? "activated" : "drafted"}`);
}

export async function deleteKnowledgeAction(id: string) {
  const user = await requireRole(["admin", "sales"]);
  if (!entityId.safeParse(id).success) redirect(`${base}?error=invalid-input`);
  const existing = await prisma.waAiKnowledge.findUnique({ where: { id } });
  if (!existing) redirect(`${base}?error=not-found`);

  await prisma.waAiKnowledge.delete({ where: { id } });
  await logKnowledgeEvent("delete", user.username, { id, title: existing.title, answer: existing.answer });
  revalidatePath(base);
  redirect(`${base}?success=deleted`);
}

/** "Jawab & simpan": jadikan pertanyaan belum terjawab sebagai entri pengetahuan aktif, lalu tutup pertanyaannya. */
export async function answerUnansweredAction(unansweredId: string, formData: FormData) {
  const user = await requireRole(["admin", "sales"]);
  const data = parseKnowledgeForm(formData);
  if (!entityId.safeParse(unansweredId).success || !data) redirect(`${base}?error=invalid-input`);

  const unanswered = await prisma.waAiUnanswered.findUnique({ where: { id: unansweredId } });
  if (!unanswered) redirect(`${base}?error=not-found`);

  const created = await prisma.$transaction(async (tx) => {
    const entry = await tx.waAiKnowledge.create({ data: { ...data, status: "ACTIVE", updatedBy: user.username } });
    await tx.waAiUnanswered.update({ where: { id: unansweredId }, data: { status: "RESOLVED", resolvedKnowledgeId: entry.id } });
    return entry;
  });
  await logKnowledgeEvent("answer", user.username, { id: created.id, fromQuestion: unanswered.question });
  revalidatePath(base);
  redirect(`${base}?success=answered`);
}

export async function ignoreUnansweredAction(unansweredId: string) {
  const user = await requireRole(["admin", "sales"]);
  if (!entityId.safeParse(unansweredId).success) redirect(`${base}?error=invalid-input`);
  const existing = await prisma.waAiUnanswered.findUnique({ where: { id: unansweredId }, select: { id: true, question: true } });
  if (!existing) redirect(`${base}?error=not-found`);

  await prisma.waAiUnanswered.update({ where: { id: unansweredId }, data: { status: "IGNORED" } });
  await logKnowledgeEvent("ignore", user.username, { id: unansweredId, question: existing.question });
  revalidatePath(base);
  redirect(`${base}?success=ignored`);
}
