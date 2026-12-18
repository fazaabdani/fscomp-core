import { NextResponse } from "next/server";
import { forbidden, hasFonnteWebhookAccess } from "@/lib/api-auth";
import { parseFonnteInboundWebhook, resolveWaChannelFromDevice } from "@/lib/fonnte-client";
import { processDueWaReplies, receiveWaIncomingMessage, scheduleWaReply } from "@/lib/wa-ai-orchestrator";

export const dynamic = "force-dynamic";

/**
 * Endpoint langsung dari Fonnte, tanpa lewat n8n. URL webhook yang didaftarkan ke Fonnte
 * harus pakai query param ?key=<FONNTE_WEBHOOK_SECRET> karena Fonnte tidak kirim header
 * verifikasi apa pun untuk webhook masuk.
 *
 * Webhook hanya MENERIMA pesan dan menjadwalkan balasan; balasan dikirim beberapa detik
 * kemudian (gabung gelembung chat) oleh scheduleWaReply, dengan sapuan /api/wa/sweep sebagai
 * cadangan bila server restart di tengah penantian.
 */
export async function POST(request: Request) {
  if (!hasFonnteWebhookAccess(request)) return forbidden();

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "INVALID_JSON" }, { status: 400 });
  }

  const parsed = parseFonnteInboundWebhook(body);
  if (!parsed) {
    return NextResponse.json({ ok: false, error: "INVALID_PAYLOAD" }, { status: 400 });
  }

  if (parsed.isGroupMessage) {
    return NextResponse.json({ ok: true, skipped: true, reason: "group_message" });
  }

  const channel = resolveWaChannelFromDevice(parsed.device);

  const received = await receiveWaIncomingMessage({
    phone: parsed.phone,
    message: parsed.message,
    customerName: parsed.customerName,
    channel,
    raw: body
  });

  if (received.skipped) return NextResponse.json(received);

  scheduleWaReply(received.conversationId, received.replyInMs);

  // Pengaman: balasan lain yang sudah lewat jatuh tempo (mis. server sempat restart) ikut diproses.
  void processDueWaReplies({ limit: 3 }).catch((error) => console.error("[wa-ai] sapuan oportunistik gagal", error));

  return NextResponse.json({ ok: true, queued: true, conversationId: received.conversationId, replyInMs: received.replyInMs });
}
