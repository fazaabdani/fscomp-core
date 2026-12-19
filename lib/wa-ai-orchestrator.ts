import { Prisma, type WaLeadScore, type WaRiskLevel } from "@prisma/client";
import { prisma } from "./prisma";
import { isWaChannelActive, type WaChannelId } from "./wa-ai-channels";
import { generateWaAiCatalogReply, type WaAiCatalogReplyMessage } from "./wa-ai-catalog-reply";
import { recordUnansweredQuestion } from "./wa-ai-knowledge-store";
import {
  buildWaConversationSummary,
  inferLeadScore,
  inferRiskLevel,
  normalizeWaIntent,
  normalizeWaPhone
} from "./wa-ai-incoming";
import {
  collectPendingInbound,
  decideWaAiPolicy,
  defaultReplyDebounceSeconds,
  detectWaAiTopic,
  detectWaGreetingCorrection,
  handoverSendsBridgeMessage,
  isAdminRequiredIntent,
  isStoreOpenNow,
  maxReplyDebounceSeconds,
  replyDelayMs,
  type WaAiIntent,
  type WaAiTopic
} from "./wa-ai-policy";
import { understandWaMessage } from "./wa-ai-understand";
import { sendFonnteMessage } from "./fonnte-client";
import { splitBubbles, typingDelayMs } from "./wa-ai-compose";
import { generateWaAiAdminSuggestion, wantsSuggestion } from "./wa-ai-suggest";
import { sendTelegramLead, telegramLeadConfigured } from "./telegram";
import {
  addOfferedUnits,
  combineUnderstanding,
  describeProfileForAi,
  detectLeadSource,
  extractProfileSignals,
  mergeProfile,
  parseLeadSourceRules,
  parseProfile,
  profileSummaryLine,
  waLeadSourceLabels,
  type WaCustomerProfile,
  type WaMood,
  type WaUnderstanding
} from "./wa-ai-profile";
import {
  waAiAdminRequiredMessage,
  waAiBookingBridgeMessage,
  waAiCatalogErrorMessage,
  waAiGeneralServiceBridgeMessage,
  waAiOutsideHoursMessage,
  waAiVerifyFailedMessage
} from "./wa-ai-responses";
import {
  escapeTelegramHtml,
  formatWaAiTelegramMessage,
  shouldSendWaAiTelegram,
  waAiTelegramDedupeKey
} from "./wa-ai-telegram";

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_MESSAGES = 10;

export type WaIncomingInput = {
  phone: string;
  message: string;
  customerName?: string | null;
  intent?: string | null;
  leadScore?: WaLeadScore;
  riskLevel?: WaRiskLevel;
  channel?: WaChannelId | null;
  messageId?: string | null;
  raw?: unknown;
};

export type WaSkipReason =
  | "ai_disabled"
  | "channel_inactive"
  | "rate_limited"
  | "duplicate_message"
  | "not_due"
  | "nothing_pending";

export type WaReceiveResult =
  | { ok: true; skipped: true; reason: Exclude<WaSkipReason, "not_due" | "nothing_pending"> }
  | { ok: true; skipped: false; conversationId: string; replyInMs: number };

export type WaIncomingResult =
  | { ok: true; skipped: true; reason: WaSkipReason }
  | {
      ok: true;
      skipped: false;
      conversationId: string;
      customerId: string;
      status: string;
      leadScore: WaLeadScore;
      riskLevel: WaRiskLevel;
      intent: string;
      topic: WaAiTopic;
      decision: ReturnType<typeof decideWaAiPolicy>;
      eventId: string;
      draftReply: string;
      delivered?: boolean;
      superseded?: boolean;
      telegram: { queued: boolean; text: string };
    };

const TOPIC_MEMORY_MS = 12 * 60 * 60 * 1000;
const topicValues: WaAiTopic[] = ["BELI", "SERVIS", "RAKIT", "BELUM_JELAS"];

function isServiceTopic(topic: WaAiTopic | null | undefined) {
  return topic === "SERVIS" || topic === "RAKIT";
}

/**
 * Topik (beli/servis/rakit) disimpan di payload event keputusan terakhir, jadi tidak butuh kolom
 * baru. Hanya dipakai kalau pesan sebelumnya masih baru (12 jam), supaya obrolan basi minggu lalu
 * tidak menentukan arah pesan hari ini.
 */
async function readPreviousTopic(
  tx: Prisma.TransactionClient,
  conversationId: string,
  now: Date
): Promise<WaAiTopic | null> {
  const event = await tx.waAiEventLog.findFirst({
    where: { conversationId, eventType: "WA_INCOMING_POLICY_DECISION" },
    orderBy: { createdAt: "desc" },
    select: { payload: true, createdAt: true }
  });
  if (!event || now.getTime() - event.createdAt.getTime() > TOPIC_MEMORY_MS) return null;
  const topic = (event?.payload as { topic?: unknown } | null)?.topic;
  return topicValues.find((value) => value === topic) ?? null;
}

type DraftResult = {
  text: string;
  offeredUnitIds: string[];
  unansweredQuestion?: string | null;
  bubbleMax?: number;
  /** Ringkasan cara balasan disusun (mode CARI, pilihan, hasil pemeriksa) untuk log. */
  composed?: { mode?: string; picks?: Array<{ role: string; unitId: string }>; retried?: boolean };
  /** Pemeriksa menolak balasan (setelah coba ulang): teks sudah diganti pesan aman, percakapan diserahkan ke admin. */
  verifyFailed?: { problems: string[] };
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Kirim notifikasi admin langsung ke Telegram dari Core (butuh TELEGRAM_BOT_TOKEN dan
 * TELEGRAM_LEAD_CHAT_ID). Bila belum dikonfigurasi, antrean WaTelegramNotificationLog tetap QUEUED
 * seperti dulu. Tidak pernah melempar error.
 */
async function sendAdminTelegram(text: string, dedupeKey: string | null): Promise<boolean> {
  if (!text || !telegramLeadConfigured()) return false;
  try {
    const ok = await sendTelegramLead(escapeTelegramHtml(text));
    if (ok && dedupeKey) {
      await prisma.waTelegramNotificationLog.updateMany({ where: { dedupeKey }, data: { status: "SENT", sentAt: new Date() } });
    }
    return ok;
  } catch {
    return false;
  }
}

/** Balasan ditolak pemeriksa dua kali: serahkan percakapan ke admin dan beri tahu lewat Telegram. */
async function handleVerifyFailure(input: {
  conversationId: string;
  customer: { name: string | null };
  phone: string;
  problems: string[];
  lastMessage: string;
  profileLine: string;
  now: Date;
}) {
  const conversation = await prisma.waConversation.update({
    where: { id: input.conversationId },
    data: { status: "WAITING_ADMIN" },
    select: { leadScore: true, riskLevel: true }
  });
  await prisma.waAiEventLog.create({
    data: {
      conversationId: input.conversationId,
      eventType: "WA_REPLY_VERIFY_FAILED",
      status: "FAILED",
      reason: "verification_rejected_twice",
      payload: { problems: input.problems }
    }
  });
  const dedupeKey = waAiTelegramDedupeKey({
    conversationId: input.conversationId,
    eventType: "WAITING_ADMIN",
    bucket: input.now.toISOString().slice(0, 13)
  });
  await prisma.waTelegramNotificationLog.upsert({
    where: { dedupeKey },
    update: { status: "QUEUED" },
    create: { conversationId: input.conversationId, eventType: "WAITING_ADMIN", dedupeKey, status: "QUEUED" }
  });
  const text = formatWaAiTelegramMessage({
    customerName: input.customer.name,
    phone: input.phone,
    leadScore: conversation.leadScore,
    riskLevel: conversation.riskLevel,
    intent: "BALASAN_DITAHAN",
    needs: input.profileLine,
    lastMessage: input.lastMessage,
    summary: `Balasan AI ditahan pemeriksa: ${input.problems.join(" ")}`
  });
  await sendAdminTelegram(text, dedupeKey);
}

async function responseDraft(input: {
  action: string;
  reason: string;
  intent: string;
  allowSafeCatalog: boolean;
  recentMessages: WaAiCatalogReplyMessage[];
  preferredGreeting?: string | null;
  topic: WaAiTopic;
  previousTopic: WaAiTopic | null;
  storeOpen: boolean;
  profileText?: string;
  offeredUnitIds?: string[];
  needs?: WaCustomerProfile;
}): Promise<DraftResult> {
  const closed = !input.storeOpen;
  const plain = (text: string): DraftResult => ({ text, offeredUnitIds: [], bubbleMax: 1 });

  if (input.action === "BLOCK_AI") return plain("");

  // Pesan jembatan hanya sekali. Setelah di tangan admin, bot diam.
  if (input.action === "HANDOVER_ADMIN") {
    return plain(handoverSendsBridgeMessage(input.reason) ? waAiAdminRequiredMessage({ closed }) : "");
  }
  if (input.action === "BRIDGE_AND_HANDOVER") return plain(waAiBookingBridgeMessage({ closed }));
  if (input.reason === "catalog_error") return plain(waAiCatalogErrorMessage());

  // Pertama kali pelanggan bilang servis: template tetap. Setelahnya (biaya? tipe? keluhan?)
  // dijawab AI mode servis, bukan ditawari laptop.
  if (input.intent === "GENERAL_SERVICE" && !isServiceTopic(input.previousTopic)) {
    return plain(waAiGeneralServiceBridgeMessage({ closed }));
  }

  const serviceMode = isServiceTopic(input.topic);
  if (input.action === "AUTO_REPLY" && (input.allowSafeCatalog || serviceMode)) {
    const generated = await generateWaAiCatalogReply({
      messages: input.recentMessages,
      preferredGreeting: input.preferredGreeting,
      topic: input.topic,
      profileText: input.profileText,
      offeredUnitIds: input.offeredUnitIds,
      needs: input.needs
    });
    if (generated) {
      if (generated.verification && !generated.verification.ok) {
        return {
          text: waAiVerifyFailedMessage({ closed }),
          offeredUnitIds: [],
          bubbleMax: 1,
          verifyFailed: { problems: generated.verification.problems },
          composed: { mode: generated.mode, retried: generated.verification.retried }
        };
      }
      return {
        text: generated.reply,
        offeredUnitIds: generated.recommendedUnitIds,
        unansweredQuestion: generated.unansweredQuestion ?? null,
        bubbleMax: generated.bubbleMax,
        composed: {
          mode: generated.mode,
          picks: generated.picks?.map((p) => ({ role: p.role, unitId: p.unitId })),
          retried: generated.verification?.retried
        }
      };
    }
    if (serviceMode) return plain(waAiGeneralServiceBridgeMessage({ closed }));
    return plain(closed ? waAiOutsideHoursMessage() : waAiCatalogErrorMessage());
  }

  return plain("");
}

function telegramEventType(input: {
  action: string;
  reason: string;
  riskLevel: string;
  intent: string;
  topic: WaAiTopic;
}) {
  if (input.riskLevel === "RISK") return "RISK";
  if (input.reason === "hot_lead") return "HOT_SERIOUS";
  if (input.action === "AUTO_REPLY" && isServiceTopic(input.topic)) return "GENERAL_SERVICE";
  if (input.reason === "general_service_inquiry") return "GENERAL_SERVICE";
  if (input.reason === "troubleshooting_inquiry") return "TROUBLESHOOTING";
  if (input.intent === "ADMIN_REQUEST") return "ADMIN_REQUEST";
  if (input.action === "BRIDGE_AND_HANDOVER" || input.action === "HANDOVER_ADMIN") return "WAITING_ADMIN";
  return "NONE";
}

/**
 * Setting ini sudah di-seed sejak migration awal (Tahap 1-6, Codex) tapi belum pernah
 * benar-benar dibaca kode mana pun sampai sekarang — jadi walau tabelnya sudah ada,
 * dia belum berfungsi jadi kill switch. Default true kalau row-nya somehow tidak ada.
 */
async function isWaAiEnabled(): Promise<boolean> {
  const setting = await prisma.waAiSetting.findUnique({ where: { key: "ai_enabled" } });
  if (!setting) return true;
  return setting.value !== false;
}


const REPLY_LEASE_MS = 2 * 60_000;

async function getLeadSourceRules() {
  const setting = await prisma.waAiSetting.findUnique({ where: { key: "lead_source_rules" } });
  return parseLeadSourceRules(setting?.value) ?? undefined;
}

/** Riwayat beli dari nota kasir (nomor pembeli dicocokkan setelah dibersihkan dari spasi/tanda). */
async function lookupPastPurchases(tx: Prisma.TransactionClient, phone: string) {
  const digits = normalizeWaPhone(phone);
  const local = digits.startsWith("62") ? `0${digits.slice(2)}` : digits;
  const rows = await tx.$queryRaw<Array<{ purchases: number; last: Date | null }>>`
    SELECT COUNT(*)::int AS purchases, MAX("soldAt") AS last
    FROM "Sale"
    WHERE "voidedAt" IS NULL
      AND regexp_replace(COALESCE("buyerPhone", ''), '[^0-9]', '', 'g') IN (${digits}, ${local})`;
  const row = rows[0];
  return row && row.purchases > 0 ? { purchases: row.purchases, last: row.last } : null;
}

async function getReplyDebounceSeconds(): Promise<number> {
  const setting = await prisma.waAiSetting.findUnique({ where: { key: "reply_debounce_seconds" } });
  const raw = setting?.value;
  const value = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() ? Number(raw) : NaN;
  if (!Number.isFinite(value)) return defaultReplyDebounceSeconds;
  return Math.min(Math.max(value, 0), maxReplyDebounceSeconds);
}

/**
 * TAHAP 1 dari 2: menerima pesan. Hanya menyimpan pesan dan menandai kapan bot boleh membalas
 * (replyDueAt). Tidak memanggil AI dan tidak mengirim apa pun, jadi webhook bisa menjawab Fonnte
 * seketika. Tiap gelembung baru menggeser replyDueAt, sehingga beberapa gelembung beruntun
 * dibalas sekali.
 */
export async function receiveWaIncomingMessage(
  input: WaIncomingInput,
  options: { delayMs?: number } = {}
): Promise<WaReceiveResult> {
  if (!(await isWaAiEnabled())) {
    return { ok: true, skipped: true, reason: "ai_disabled" };
  }

  if (!(await isWaChannelActive(input.channel))) {
    return { ok: true, skipped: true, reason: "channel_inactive" };
  }

  if (input.messageId) {
    const existing = await prisma.waMessage.findUnique({ where: { providerMessageId: input.messageId } });
    if (existing) return { ok: true, skipped: true, reason: "duplicate_message" };
  }

  const phone = normalizeWaPhone(input.phone);

  const recentInboundCount = await prisma.waMessage.count({
    where: {
      direction: "INBOUND",
      createdAt: { gte: new Date(Date.now() - RATE_LIMIT_WINDOW_MS) },
      conversation: { phone }
    }
  });
  if (recentInboundCount >= RATE_LIMIT_MAX_MESSAGES) {
    return { ok: true, skipped: true, reason: "rate_limited" };
  }

  const now = new Date();
  const delayMs = options.delayMs ?? replyDelayMs(input.message, await getReplyDebounceSeconds());
  const replyDueAt = new Date(now.getTime() + delayMs);
  const rawPayload = (input.raw === undefined || input.raw === null ? input : input.raw) as Prisma.InputJsonValue;
  const leadSourceRules = await getLeadSourceRules();

  try {
    const conversationId = await prisma.$transaction(async (tx) => {
      let customer = await tx.waCustomer.upsert({
        where: { phone },
        create: { phone, name: input.customerName || null, customerAiPolicy: "AUTO_SAFE" },
        update: { ...(input.customerName ? { name: input.customerName } : {}) }
      });

      const greetingCorrection = detectWaGreetingCorrection(input.message);
      if (greetingCorrection && greetingCorrection !== customer.preferredGreeting) {
        customer = await tx.waCustomer.update({
          where: { id: customer.id },
          data: { preferredGreeting: greetingCorrection }
        });
      }

      // Asal chat dicatat sekali, dari pesan pertama yang memberi petunjuk, dan tidak ditimpa lagi.
      if (!customer.leadSource) {
        const found = detectLeadSource(input.message, input.raw, leadSourceRules);
        if (found) {
          customer = await tx.waCustomer.update({
            where: { id: customer.id },
            data: { leadSource: found.source, leadSourceNote: found.evidence.slice(0, 120) }
          });
        }
      }

      const openConversation = await tx.waConversation.findFirst({
        where: { customerId: customer.id, status: { in: ["OPEN", "PENDING_ADMIN", "WAITING_ADMIN"] } },
        orderBy: { updatedAt: "desc" }
      });

      const conversation = openConversation
        ? await tx.waConversation.update({
            where: { id: openConversation.id },
            data: { phone, lastMessageAt: now, replyDueAt }
          })
        : await tx.waConversation.create({
            data: { customerId: customer.id, phone, lastMessageAt: now, replyDueAt }
          });

      await tx.waMessage.create({
        data: {
          conversationId: conversation.id,
          direction: "INBOUND",
          senderName: input.customerName || null,
          body: input.message,
          rawPayload,
          providerMessageId: input.messageId || null
        }
      });

      return conversation.id;
    });

    return { ok: true, skipped: false, conversationId, replyInMs: delayMs };
  } catch (error) {
    if (input.messageId && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { ok: true, skipped: true, reason: "duplicate_message" };
    }
    throw error;
  }
}

type ReplyHints = { intent?: string | null; leadScore?: WaLeadScore; riskLevel?: WaRiskLevel };

/**
 * Langkah PAHAM (AI kecil) dijalankan SEBELUM transaksi database karena memanggil jaringan.
 * Dilewati bila hasilnya tidak akan dipakai: AI mati, jalur n8n yang sudah memberi intent,
 * pelanggan tidak AUTO_SAFE, sudah di tangan admin, atau kata kunci sudah memastikan perlu admin.
 */
async function prepareUnderstanding(
  conversationId: string,
  hints?: ReplyHints
): Promise<{ understanding: WaUnderstanding; pendingCount: number } | null> {
  if (hints?.intent) return null;
  const setting = await prisma.waAiSetting.findUnique({ where: { key: "understand_enabled" } });
  if (setting?.value === false) return null;

  const row = await prisma.waConversation.findUnique({
    where: { id: conversationId },
    select: {
      status: true,
      aiTakeoverAllowed: true,
      lastAdminResponseAt: true,
      customer: { select: { customerAiPolicy: true } }
    }
  });
  if (!row || row.customer.customerAiPolicy !== "AUTO_SAFE" || row.status === "WAITING_ADMIN") return null;
  if (row.lastAdminResponseAt && !row.aiTakeoverAllowed) return null;

  const recent = await prisma.waMessage.findMany({
    where: { conversationId },
    orderBy: { createdAt: "desc" },
    take: 30,
    select: { direction: true, body: true }
  });
  const pending = collectPendingInbound(recent);
  if (pending.length === 0) return null;
  const merged = pending.join("\n");
  if (isAdminRequiredIntent(normalizeWaIntent(null, merged))) return null;

  const understanding = await understandWaMessage({
    transcript: recent.slice(pending.length).reverse(),
    pendingText: merged
  });
  return understanding ? { understanding, pendingCount: pending.length } : null;
}

/**
 * TAHAP 2 dari 2: membalas. Mengklaim percakapan yang sudah jatuh tempo (hanya satu proses yang
 * menang), menggabung semua gelembung yang belum dijawab jadi satu pertanyaan, menjalankan
 * keputusan kebijakan, menyusun balasan, lalu mengirim lewat Fonnte (deliver "fonnte") atau
 * mengembalikannya ke pemanggil (deliver "return", jalur n8n lama).
 */
export async function processWaConversationReply(
  conversationId: string,
  options: { deliver: "fonnte" | "return"; hints?: ReplyHints }
): Promise<WaIncomingResult> {
  const claimNow = new Date();
  const lease = new Date(claimNow.getTime() + REPLY_LEASE_MS);
  const claimed = await prisma.waConversation.updateMany({
    where: { id: conversationId, replyDueAt: { lte: claimNow } },
    data: { replyDueAt: lease }
  });
  if (claimed.count === 0) return { ok: true, skipped: true, reason: "not_due" };

  const release = () =>
    prisma.waConversation.updateMany({ where: { id: conversationId, replyDueAt: lease }, data: { replyDueAt: null } });

  try {
    // Saklar mati yang dinyalakan saat menunggu tetap dihormati.
    if (!(await isWaAiEnabled())) {
      await release();
      return { ok: true, skipped: true, reason: "ai_disabled" };
    }

    const now = new Date();
    const hints = options.hints;
    const understood = await prepareUnderstanding(conversationId, hints);

    const result = await prisma.$transaction(async (tx) => {
      const row = await tx.waConversation.findUnique({ where: { id: conversationId }, include: { customer: true } });
      if (!row) return null;
      const { customer: loadedCustomer, ...conversation } = row;
      let customer = loadedCustomer;

      const recent = await tx.waMessage.findMany({
        where: { conversationId },
        orderBy: { createdAt: "desc" },
        take: 30,
        select: { direction: true, body: true }
      });
      const pending = collectPendingInbound(recent);
      if (pending.length === 0) return null;
      const mergedMessage = pending.join("\n");

      // Kata kunci (cepat, pasti) digabung dengan pemahaman AI kecil. Pemahaman dibuang bila
      // gelembung berubah sejak AI membacanya.
      const ai = understood && understood.pendingCount === pending.length ? understood.understanding : null;
      const ruleIntent = normalizeWaIntent(hints?.intent, mergedMessage);
      const combined = combineUnderstanding({ ruleIntent, ruleSignals: extractProfileSignals(mergedMessage), ai });
      const intent = combined.intent as WaAiIntent;
      const leadScore = inferLeadScore(intent, hints?.leadScore);
      const riskLevel = inferRiskLevel(intent, hints?.riskLevel);

      const previousTopic = await readPreviousTopic(tx, conversationId, now);
      const topic: WaAiTopic = detectWaAiTopic(mergedMessage) ?? combined.aiTopic ?? previousTopic ?? "BELUM_JELAS";

      // Profil kebutuhan: belajar dari gelembung ini, simpan hanya bila ada yang berubah.
      const previousProfile = parseProfile(customer.profile);
      const profile = mergeProfile(previousProfile, combined.signals, now);
      const profileChanged = profile.updatedAt !== previousProfile.updatedAt;
      const past = await lookupPastPurchases(tx, conversation.phone);
      const pastChanged =
        past !== null &&
        (!customer.isKnownCustomer || customer.lastDealAt?.getTime() !== (past.last?.getTime() ?? undefined));
      if (profileChanged || pastChanged) {
        customer = await tx.waCustomer.update({
          where: { id: customer.id },
          data: {
            ...(profileChanged ? { profile: profile as Prisma.InputJsonValue } : {}),
            ...(past ? { isKnownCustomer: true, lastDealAt: past.last } : {})
          }
        });
      }

      const decision = decideWaAiPolicy({
        customerPolicy: customer.customerAiPolicy,
        status: conversation.status,
        leadScore,
        riskLevel,
        intent,
        aiTakeoverAllowed: conversation.aiTakeoverAllowed,
        lastAdminResponseAt: conversation.lastAdminResponseAt,
        now
      });

      const summary = buildWaConversationSummary({ customer, conversation, intent, topic, lastMessage: mergedMessage });
      const nextStatus = decision.nextStatus ?? conversation.status;
      const updatedConversation = await tx.waConversation.update({
        where: { id: conversationId },
        data: { status: nextStatus, summary, leadScore, riskLevel, intent }
      });

      const event = await tx.waAiEventLog.create({
        data: {
          conversationId,
          eventType: "WA_INCOMING_POLICY_DECISION",
          status: decision.action === "AUTO_REPLY" ? "INFO" : "QUEUED",
          reason: decision.reason,
          payload: {
            action: decision.action,
            nextStatus,
            notifyAdmin: decision.notifyAdmin,
            allowSafeCatalog: decision.allowSafeCatalog,
            outsideOperationalHours: decision.outsideOperationalHours,
            intent,
            topic,
            leadScore,
            riskLevel,
            bubbles: pending.length,
            understood: Boolean(ai),
            mood: combined.mood,
            escalatedByAi: combined.escalated
          }
        }
      });

      const notifyEventType = telegramEventType({ action: decision.action, reason: decision.reason, riskLevel, intent, topic });
      // Topik servis/rakit selalu memberi tahu admin (sekali per jam per percakapan), karena bot
      // tidak punya data servis dan tidak boleh menjawab biaya.
      const notifyAdmin = decision.notifyAdmin || (decision.action === "AUTO_REPLY" && isServiceTopic(topic));
      const shouldNotify = notifyAdmin && shouldSendWaAiTelegram(notifyEventType);
      const telegramText = shouldNotify
        ? formatWaAiTelegramMessage({
            customerName: customer.name,
            phone: conversation.phone,
            leadScore,
            riskLevel,
            intent,
            topic,
            mood: combined.mood,
            needs: profileSummaryLine(profile),
            leadSource: customer.leadSource ? (waLeadSourceLabels[customer.leadSource] ?? customer.leadSource) : undefined,
            returningPurchases: past?.purchases,
            lastMessage: mergedMessage,
            summary
          })
        : "";

      let telegramDedupeKey: string | null = null;
      if (shouldNotify) {
        const dedupeKey = waAiTelegramDedupeKey({
          conversationId,
          eventType: notifyEventType,
          bucket: now.toISOString().slice(0, 13)
        });
        telegramDedupeKey = dedupeKey;
        await tx.waTelegramNotificationLog.upsert({
          where: { dedupeKey },
          update: { status: "QUEUED" },
          create: { conversationId, eventType: notifyEventType, dedupeKey, status: "QUEUED" }
        });
      }

      return {
        customer,
        conversation: updatedConversation,
        decision,
        event,
        topic,
        previousTopic,
        profile,
        past,
        mood: combined.mood as WaMood,
        intent,
        leadScore,
        riskLevel,
        shouldNotify,
        telegramText,
        telegramDedupeKey,
        recentMessages: recent.slice(0, 10).reverse()
      };
    });

    if (!result) {
      await release();
      return { ok: true, skipped: true, reason: "nothing_pending" };
    }

    // Beri tahu admin lebih dulu, tanpa menunggu AI menyusun jawaban. Hanya bila Telegram dikonfigurasi di Core.
    if (result.shouldNotify) await sendAdminTelegram(result.telegramText, result.telegramDedupeKey);

    const draft = await responseDraft({
      action: result.decision.action,
      reason: result.decision.reason,
      intent: result.intent,
      allowSafeCatalog: result.decision.allowSafeCatalog,
      recentMessages: result.recentMessages,
      preferredGreeting: result.customer.preferredGreeting,
      topic: result.topic,
      previousTopic: result.previousTopic,
      storeOpen: isStoreOpenNow(now),
      profileText: describeProfileForAi(result.profile, {
        returningCustomer: result.past ? { purchases: result.past.purchases } : null,
        mood: result.mood
      }),
      offeredUnitIds: result.profile.offeredUnitIds,
      needs: result.profile
    });
    const draftReply = draft.text;

    let delivered: boolean | undefined;
    let superseded = false;

    if (draftReply) {
      // Pelanggan menulis lagi saat AI menyusun jawaban: buang jawaban basi, gelembung baru
      // diproses ulang bersama yang lama. Hanya untuk jawaban AI; pesan jembatan ke admin
      // (template, status sudah berubah) tetap dikirim.
      if (result.decision.action === "AUTO_REPLY") {
        const fresh = await prisma.waConversation.findUnique({
          where: { id: conversationId },
          select: { replyDueAt: true }
        });
        superseded = fresh?.replyDueAt?.getTime() !== lease.getTime();
      }

      if (superseded) {
        await prisma.waAiEventLog.create({
          data: { conversationId, eventType: "WA_REPLY_SUPERSEDED", status: "INFO", reason: "customer_wrote_again" }
        });
      } else {
        await prisma.waMessage.create({
          data: { conversationId, direction: "AI_OUTBOUND", body: draftReply }
        });
        if (draft.unansweredQuestion) {
          await recordUnansweredQuestion({ question: draft.unansweredQuestion, conversationId });
        }
        if (draft.composed) {
          await prisma.waAiEventLog.create({
            data: { conversationId, eventType: "WA_REPLY_COMPOSED", status: "INFO", payload: draft.composed as Prisma.InputJsonValue }
          });
        }
        if (draft.verifyFailed) {
          await handleVerifyFailure({
            conversationId,
            customer: result.customer,
            phone: result.conversation.phone,
            problems: draft.verifyFailed.problems,
            lastMessage: result.recentMessages.filter((m) => m.direction === "INBOUND").slice(-1)[0]?.body ?? "-",
            profileLine: profileSummaryLine(result.profile),
            now
          });
        }
        if (draft.offeredUnitIds.length > 0) {
          const withOffered: WaCustomerProfile = addOfferedUnits(result.profile, draft.offeredUnitIds, now);
          await prisma.waCustomer.update({
            where: { id: result.customer.id },
            data: { profile: withOffered as Prisma.InputJsonValue }
          });
        }
        if (options.deliver === "fonnte") {
          const bubbles = splitBubbles(draftReply, draft.bubbleMax ?? 3);
          delivered = true;
          for (let i = 0; i < bubbles.length; i += 1) {
            if (i > 0) await sleep(typingDelayMs(bubbles[i]));
            const ok = await sendFonnteMessage({ target: result.conversation.phone, message: bubbles[i] });
            if (!ok) {
              delivered = false;
              break;
            }
          }
          await prisma.waAiEventLog.create({
            data: {
              conversationId,
              eventType: "DIRECT_REPLY_SENT",
              status: delivered ? "SENT" : "FAILED",
              reason: delivered ? null : "fonnte_send_failed"
            }
          });
        }
      }
    }

    // MODE SARAN: nego/komplain/garansi/pembayaran/refund diserahkan ke admin, tapi bot menyiapkan
    // draf balasan. Draf hanya disimpan sebagai event dan dikirim admin lewat dashboard.
    if (!superseded && result.decision.action !== "AUTO_REPLY" && wantsSuggestion(result.intent)) {
      try {
        const suggestion = await generateWaAiAdminSuggestion({
          intent: result.intent,
          messages: result.recentMessages,
          customerName: result.customer.name,
          now
        });
        if (suggestion) {
          await prisma.waAiEventLog.create({
            data: {
              conversationId,
              eventType: "WA_REPLY_SUGGESTION",
              status: "INFO",
              reason: result.intent,
              payload: { text: suggestion.text, intent: result.intent }
            }
          });
        }
      } catch {
        // Saran bersifat bonus: kegagalannya tidak boleh mengganggu alur utama.
      }
    }

    await release();

    return {
      ok: true,
      skipped: false,
      conversationId,
      customerId: result.customer.id,
      status: result.conversation.status,
      leadScore: result.leadScore,
      riskLevel: result.riskLevel,
      intent: result.intent,
      topic: result.topic,
      decision: result.decision,
      eventId: result.event.id,
      draftReply: superseded ? "" : draftReply,
      delivered,
      superseded,
      telegram: { queued: result.shouldNotify, text: result.telegramText }
    };
  } catch (error) {
    await prisma.waAiEventLog
      .create({
        data: {
          conversationId,
          eventType: "WA_REPLY_PROCESS_FAILED",
          status: "FAILED",
          reason: error instanceof Error ? error.message.slice(0, 300) : "unknown_error"
        }
      })
      .catch(() => undefined);
    await release().catch(() => undefined);
    throw error;
  }
}

/** Jadwalkan balasan di proses ini. Cadangannya: sapuan (processDueWaReplies) bila proses mati. */
export function scheduleWaReply(conversationId: string, delayMs: number) {
  return setTimeout(() => {
    processWaConversationReply(conversationId, { deliver: "fonnte" }).catch((error) => {
      console.error("[wa-ai] balasan terjadwal gagal", error);
    });
  }, delayMs + 250);
}

/**
 * Proses semua percakapan yang balasannya sudah jatuh tempo tapi belum tertangani (server
 * restart saat menunggu, atau proses mati di tengah jalan). Dipanggil sapuan terjadwal dan,
 * sebagai pengaman, tiap ada pesan masuk baru.
 */
export async function processDueWaReplies(options: { limit?: number } = {}) {
  const due = await prisma.waConversation.findMany({
    where: { replyDueAt: { lte: new Date() } },
    orderBy: { replyDueAt: "asc" },
    take: options.limit ?? 10,
    select: { id: true }
  });

  let processed = 0;
  let replied = 0;
  let failed = 0;
  for (const { id } of due) {
    try {
      const result = await processWaConversationReply(id, { deliver: "fonnte" });
      if (!result.skipped) {
        processed += 1;
        if (result.draftReply) replied += 1;
      }
    } catch (error) {
      failed += 1;
      console.error("[wa-ai] sapuan gagal memproses", id, error);
    }
  }
  return { checked: due.length, processed, replied, failed };
}

/**
 * Jalur lama yang sinkron (endpoint n8n): terima lalu langsung proses tanpa jeda, balasan
 * dikembalikan ke pemanggil. Perilakunya sama dengan sebelum ada jeda gabung gelembung.
 */
export async function processWaIncomingMessage(input: WaIncomingInput): Promise<WaIncomingResult> {
  const received = await receiveWaIncomingMessage(input, { delayMs: 0 });
  if (received.skipped) return received;
  return processWaConversationReply(received.conversationId, {
    deliver: "return",
    hints: { intent: input.intent, leadScore: input.leadScore, riskLevel: input.riskLevel }
  });
}
