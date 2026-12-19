import { getWaAiPersonaPrompt, getWaAiStoreInfo } from "./wa-ai-catalog-reply";
import { loadKnowledgeForPrompt } from "./wa-ai-knowledge-store";
import { parseRupiahAmounts, verifyReply } from "./wa-ai-compose";
import type { WaAiIntent } from "./wa-ai-policy";

/**
 * MODE SARAN: untuk topik yang tidak boleh dijawab bot sendiri (nego, komplain, klaim garansi,
 * pembayaran, refund), bot menyiapkan DRAF balasan untuk admin. Draf tidak pernah dikirim otomatis:
 * admin membacanya di dashboard, boleh mengubah, lalu menekan Kirim.
 */
export const suggestionIntents: WaAiIntent[] = ["NEGOTIATION", "COMPLAINT", "WARRANTY", "REFUND", "PAYMENT"];

export function wantsSuggestion(intent: string | null | undefined): boolean {
  return !!intent && (suggestionIntents as string[]).includes(intent);
}

const intentGuide: Record<string, string> = {
  NEGOTIATION:
    "Pelanggan menawar harga. Jangan menyetujui atau menolak angka dan JANGAN menyebut potongan/diskon. Tulis jawaban sopan yang menghargai tawaran dan mengajak admin memutuskan, atau tanyakan kapan pelanggan bisa datang/melihat unit.",
  COMPLAINT:
    "Pelanggan mengeluh. Awali dengan empati singkat dan minta maaf atas ketidaknyamanan tanpa mengakui kesalahan tertentu, lalu tanyakan detail (unit/nota/kendala) agar admin bisa menindaklanjuti. Jangan berjanji ganti rugi.",
  WARRANTY:
    "Pelanggan membahas klaim garansi. Ucapkan terima kasih sudah menghubungi, minta nomor nota/foto kendala, dan jelaskan admin akan memeriksa. Jangan menjanjikan klaim diterima.",
  REFUND: "Pelanggan membahas pengembalian dana. Jangan menjanjikan apa pun; minta nomor nota dan alasan, lalu sampaikan admin yang memproses.",
  PAYMENT:
    "Pelanggan membahas pembayaran/transfer. Jangan menyebut nomor rekening yang tidak ada di INFO_TOKO atau PENGETAHUAN_TOKO. Minta bukti/konfirmasi bila perlu dan sampaikan admin yang memverifikasi."
};

export type WaAiSuggestion = { text: string; problems: string[] };

/** Susun draf untuk admin. Mengembalikan null bila AI tidak tersedia atau draf gagal pemeriksa (admin menulis sendiri). */
export async function generateWaAiAdminSuggestion(input: {
  intent: string;
  messages: Array<{ direction: string; body: string }>;
  customerName?: string | null;
  now?: Date;
}): Promise<WaAiSuggestion | null> {
  const apiKey = process.env.OPENAI_API_KEY;
  const model = process.env.WA_AI_MODEL || process.env.OPENAI_MODEL;
  if (!apiKey || !model) return null;

  const recent = input.messages.slice(-8);
  const customerText = recent.filter((m) => m.direction === "INBOUND").map((m) => m.body).join("\n");
  const [persona, storeInfo, knowledge] = await Promise.all([
    getWaAiPersonaPrompt(),
    getWaAiStoreInfo(),
    loadKnowledgeForPrompt(customerText, input.now ?? new Date())
  ]);

  const system = [
    persona,
    "",
    "KAMU MENYIAPKAN DRAF BALASAN UNTUK ADMIN FS COMP. Admin akan membaca dan boleh mengubahnya sebelum dikirim, tapi tulis seolah langsung dikirim ke pelanggan.",
    `PANDUAN: ${intentGuide[input.intent] ?? "Tulis balasan sopan dan jujur; hal yang tidak tahu bilang akan dicek admin."}`,
    "ATURAN: Bahasa Indonesia santai-sopan seperti admin toko, 1-3 kalimat pendek, tanpa markdown. Jangan menyebut harga, diskon, jangka waktu, atau janji yang tidak tertulis di INFO_TOKO/PENGETAHUAN_TOKO atau pesan pelanggan. Jangan mengaku sebagai manusia atau bot.",
    "",
    `INFO_TOKO:\n${storeInfo}`,
    knowledge.text ? `\nPENGETAHUAN_TOKO (resmi dari admin):\n${knowledge.text}` : ""
  ].join("\n");

  const transcript = recent
    .map((m) => `${m.direction === "INBOUND" ? "Pelanggan" : "Admin"}: ${m.body}`)
    .join("\n");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: `${input.customerName ? `Nama pelanggan: ${input.customerName}\n` : ""}Percakapan:\n${transcript}\n\nTulis draf balasan admin (teks saja).` }
        ],
        temperature: 0.4
      }),
      signal: controller.signal
    });
    if (!response.ok) return null;
    const data = await response.json();
    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) return null;
    const draft = text.trim().slice(0, 800);

    const allowedText = [recent.map((m) => m.body).join("\n"), storeInfo, knowledge.text, persona].join("\n");
    const verdict = verifyReply({
      reply: draft,
      units: [],
      extraAmounts: parseRupiahAmounts(allowedText),
      allowedText,
      checkSpecs: false
    });
    // Draf yang gagal pemeriksa tidak ditampilkan: lebih baik admin menulis sendiri daripada tertipu draf salah.
    return verdict.ok ? { text: draft, problems: [] } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}
