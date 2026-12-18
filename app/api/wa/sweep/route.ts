import { NextResponse } from "next/server";
import { forbidden, hasIntegrationAccess } from "@/lib/api-auth";
import { processDueWaReplies } from "@/lib/wa-ai-orchestrator";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Pengaman balasan WA: memproses percakapan yang balasannya sudah jatuh tempo tapi belum
 * terkirim (mis. server restart saat bot menunggu gelembung berikutnya). Dipanggil tiap menit
 * oleh Coolify Scheduled Task, tanpa logic apa pun di sisi pemanggil, sama seperti
 * /api/wa/follow-up-sweep.
 */
export async function POST(request: Request) {
  if (!hasIntegrationAccess(request, "CORE_INTEGRATION_TOKEN")) return forbidden();
  const summary = await processDueWaReplies({ limit: 10 });
  return NextResponse.json({ ok: true, ...summary });
}
