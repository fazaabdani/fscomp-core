import { NextResponse } from "next/server";
import { forbidden, hasIntegrationAccess } from "@/lib/api-auth";
import { sendFonnteMessage } from "@/lib/fonnte-client";
import { prisma } from "@/lib/prisma";
import { parseProfile } from "@/lib/wa-ai-profile";
import {
  detectFollowUpRefusal,
  followUpCooldownMs,
  isFollowUpQuietTime,
  maxFollowUpsPerSweep
} from "@/lib/wa-ai-followup-rules";
import { parseRupiahAmounts, verifyReply } from "@/lib/wa-ai-compose";
import {
  generateWaAiFollowUpMessage,
  getWaFollowUpHours,
  getWaFollowUpMode,
  isConversationDueForFollowUp
} from "@/lib/wa-ai-followup";

export const dynamic = "force-dynamic";

/**
 * Dipanggil dari luar secara berkala (mis. Coolify Scheduled Task atau n8n Schedule Trigger
 * yang cuma hit URL ini, tanpa logic apa pun di situ — sama seperti prinsip di Tahap 8).
 * Hanya benar-benar mengirim kalau follow_up_mode = AUTO; selain itu no-op.
 */
export async function POST(request: Request) {
  if (!hasIntegrationAccess(request, "CORE_INTEGRATION_TOKEN")) return forbidden();

  const mode = await getWaFollowUpMode();
  if (mode !== "AUTO") {
    return NextResponse.json({ ok: true, skipped: true, reason: `mode_${mode.toLowerCase()}` });
  }

  const now = new Date();
  // Jam wajar saja (09.00-20.00 WIB). Di luar itu tidak mengirim apa pun.
  if (isFollowUpQuietTime(now)) {
    return NextResponse.json({ ok: true, skipped: true, reason: "quiet_hours" });
  }

  const hours = await getWaFollowUpHours();
  const candidates = await prisma.waConversation.findMany({
    where: {
      status: { in: ["OPEN", "PENDING_ADMIN"] },
      followupPassiveSentAt: null,
      customer: { customerAiPolicy: "AUTO_SAFE" }
    },
    include: {
      customer: true,
      messages: { orderBy: { createdAt: "desc" }, take: 10 }
    },
    take: 100
  });

  const results: Array<{ conversationId: string; sent: boolean }> = [];
  let held = 0;

  for (const conversation of candidates) {
    if (results.length >= maxFollowUpsPerSweep) break;
    const latest = conversation.messages[0];
    const due = isConversationDueForFollowUp({
      status: conversation.status,
      leadScore: conversation.leadScore,
      lastMessageAt: conversation.lastMessageAt,
      lastMessageDirection: latest?.direction ?? null,
      followupPassiveSentAt: conversation.followupPassiveSentAt,
      hours
    });
    if (!due) continue;

    // Pelanggan sudah menolak/selesai: berhenti dan tutup percakapan, jangan dihubungi lagi.
    const profile = parseProfile(conversation.customer.profile);
    const inboundTexts = conversation.messages.filter((m) => m.direction === "INBOUND").slice(0, 5).map((m) => m.body);
    const refusal = detectFollowUpRefusal(inboundTexts);
    if (refusal || profile.noFollowUp) {
      await prisma.waConversation.update({ where: { id: conversation.id }, data: { status: "CLOSED" } });
      if (refusal === "OPT_OUT" && !profile.noFollowUp) {
        await prisma.waCustomer.update({
          where: { id: conversation.customerId },
          data: { profile: { ...profile, noFollowUp: true } }
        });
      }
      await prisma.waAiEventLog.create({
        data: { conversationId: conversation.id, eventType: "FOLLOWUP_SKIPPED", status: "INFO", reason: refusal ? `customer_${refusal.toLowerCase()}` : "no_follow_up_flag" }
      });
      continue;
    }

    // Satu pelanggan satu follow-up per 3 hari, lintas percakapan.
    const recent = await prisma.waConversation.count({
      where: { customerId: conversation.customerId, followupPassiveSentAt: { gte: new Date(now.getTime() - followUpCooldownMs) } }
    });
    if (recent > 0) continue;

    const message = await generateWaAiFollowUpMessage({
      messages: conversation.messages.slice().reverse(),
      customerName: conversation.customer.name
    });
    if (!message) continue;

    // Pemeriksa yang sama dengan balasan biasa: tanpa harga/diskon karangan.
    const history = conversation.messages.map((m) => m.body).join("\n");
    const verdict = verifyReply({ reply: message, units: [], extraAmounts: parseRupiahAmounts(history), allowedText: history, checkSpecs: false });
    if (!verdict.ok) {
      held += 1;
      await prisma.waAiEventLog.create({
        data: { conversationId: conversation.id, eventType: "FOLLOWUP_HELD", status: "INFO", reason: "verification_rejected", payload: { problems: verdict.problems } }
      });
      continue;
    }

    // Claim atomically right before sending so a concurrent sweep run can't send a duplicate
    // follow-up for the same conversation (TOCTOU window between read and send).
    const claimed = await prisma.waConversation.updateMany({
      where: { id: conversation.id, followupPassiveSentAt: null },
      data: { followupPassiveSentAt: new Date() }
    });
    if (claimed.count === 0) continue;

    const sent = await sendFonnteMessage({ target: conversation.phone, message });

    await prisma.$transaction([
      prisma.waMessage.create({
        data: { conversationId: conversation.id, direction: "AI_OUTBOUND", body: message }
      }),
      prisma.waAiEventLog.create({
        data: {
          conversationId: conversation.id,
          eventType: "AUTO_FOLLOWUP_SENT",
          status: sent ? "SENT" : "FAILED",
          reason: "follow_up_sweep",
          payload: { leadScore: conversation.leadScore }
        }
      })
    ]);

    results.push({ conversationId: conversation.id, sent });
  }

  return NextResponse.json({
    ok: true,
    mode,
    checked: candidates.length,
    followedUp: results.length,
    held,
    results
  });
}
