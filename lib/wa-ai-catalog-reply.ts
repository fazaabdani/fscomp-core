import { prisma } from "./prisma";
import { getSafeWaCatalogUnits, type WaAiCatalogUnit } from "./wa-ai-catalog";
import { loadKnowledgeForPrompt } from "./wa-ai-knowledge-store";
import { parseRupiahAmounts, verifyReply } from "./wa-ai-compose";
import { pickUnits, wantsFullList, type PickNeeds, type PickResult } from "./wa-ai-pick";
import { isStoreOpenNow, storeHoursText, type WaAiTopic } from "./wa-ai-policy";

/**
 * Info toko yang boleh disebut AI. Bisa diedit dari /wa-ai (setting `store_info`), ini cuma isi awal.
 * Baris bertanda "(belum diisi)" sengaja jujur: AI diminta bilang "dicek admin" untuk hal yang
 * tidak tertulis di sini, bukan menebak.
 */
export const defaultWaAiStoreInfo = [
  `JAM BUKA: ${storeHoursText}. Di luar jam itu toko tutup, kecuali sudah janjian dengan admin.`,
  "LOKASI: ada dua toko, Wiradesa dan Kajen. Lokasi tiap unit tertera di daftar stok. Alamat lengkap: (belum diisi, bilang admin yang kirim lokasinya).",
  "GARANSI: semua laptop bergaransi toko, tertulis di nota: hardware 3 minggu, software 3 bulan.",
  "BONUS: tas dan mouse untuk pembelian laptop.",
  "SERVIS & RAKIT PC: kami terima servis/reparasi laptop dan PC serta rakit PC. Biaya dicek setelah unit diperiksa, jangan sebut angka.",
  "CARA BAYAR: (belum diisi, bilang admin yang konfirmasi).",
  "KIRIM / COD: (belum diisi, bilang admin yang konfirmasi).",
  "NEGO: (belum diisi, harga tidak boleh dijanjikan turun, bilang admin yang menentukan)."
].join("\n");

export async function getWaAiStoreInfo(): Promise<string> {
  const setting = await prisma.waAiSetting.findUnique({ where: { key: "store_info" } });
  if (setting && typeof setting.value === "string" && setting.value.trim()) return setting.value;
  return defaultWaAiStoreInfo;
}

export const defaultWaAiPersonaPrompt =
  "Kamu adalah admin sales FS Comp yang ramah, santai, dan sigap. Tanya kebutuhan dan budget dulu kalau belum jelas dari histori chat. " +
  "Rekomendasikan maksimal 2-3 unit dengan alasan singkat kenapa cocok untuk kebutuhan customer. " +
  "Selalu tutup pesan dengan satu ajakan bertindak (misalnya nanya mau dicekkan stok fisiknya, atau mau dibantu booking). " +
  "Gaya bahasa natural seperti admin toko sungguhan, bukan seperti bot template. " +
  "Kalau ini pesan pertama di percakapan (belum ada histori sebelumnya), awali balasan dengan emoji senyum ramah (misalnya 😊) sebelum kalimat pertama - untuk pesan-pesan berikutnya di percakapan yang sama tidak perlu emoji pembuka lagi. " +
  "Kalau customer secara eksplisit minta 'list lengkap', 'semua unit', atau 'list komplit', tampilkan SEMUA unit yang relevan dari stok yang tersedia lengkap dengan harga masing-masing, jangan dibatasi 2-3 unit saja.";

const hardSafetyPreamble = [
  "Kamu adalah asisten AI WhatsApp untuk toko laptop FS Comp.",
  "ATURAN WAJIB yang tidak boleh dilanggar apa pun alasannya:",
  "1. Hanya boleh menyebut unit yang ada di daftar STOK_TERSEDIA yang diberikan di bawah. Dilarang keras menyebut model, harga, atau spek unit lain di luar daftar itu.",
  "2. Dilarang mengarang status stok, garansi, diskon, atau harga di luar yang tercantum di STOK_TERSEDIA.",
  "3. Jangan pernah menjanjikan unit pasti tersedia — selalu sampaikan bahwa stok fisik akan dicek ulang admin sebelum deal.",
  "4. Balas selalu dalam Bahasa Indonesia.",
  "5. Field recommendedUnitIds pada output HARUS berisi id yang benar-benar ada di STOK_TERSEDIA (boleh kosong kalau tidak merekomendasikan unit tertentu, misalnya saat masih menanyakan kebutuhan customer).",
  "6. Kalau customer menyebutkan gejala/keluhan teknis pada unit (misalnya rusak, error, lemot, mati sendiri, nge-hang), boleh kasih insight kemungkinan penyebab secara umum, tapi WAJIB tutup dengan mengarahkan bawa unit ke toko (Kajen/Wiradesa) untuk pengecekan fisik memastikan penyebab pastinya — jangan pernah mendiagnosis pasti atau menjanjikan hasil servis/garansi tanpa cek langsung.",
  "7. Setiap kali membahas unit tertentu (customer bertanya soal unit itu atau kamu merekomendasikannya), WAJIB sebutkan lokasi unit tersebut sekarang (field lokasi di STOK_TERSEDIA, Kajen atau Wiradesa) — supaya customer tidak salah datang ke toko yang ternyata tidak ada unitnya.",
  "8. Kalau customer tanya kondisi kesehatan baterai atau SSD unit tertentu, sampaikan apa adanya dari field kesehatanBaterai/kesehatanSsd (dalam persen) di STOK_TERSEDIA. Kalau nilainya kosong/null, sampaikan datanya belum tercatat dan perlu dicek admin — jangan mengarang angka.",
  "9. Untuk jam buka, lokasi, garansi, bonus, cara bayar, kirim, nego, promo, retur, dan biaya servis, hanya boleh menyebut yang tertulis di INFO_TOKO atau PENGETAHUAN_TOKO. Kalau keduanya bertentangan, ikuti PENGETAHUAN_TOKO (lebih baru dan spesifik). Kalau tidak tertulis atau tertulis (belum diisi), katakan akan dicek admin. Jangan mengarang dan jangan menjanjikan potongan harga.",
  "10. Ikuti STATUS_TOKO. Kalau toko tutup, tetap bantu menjawab, tapi jangan menyuruh datang atau menjanjikan admin membalas sekarang; sebut jam buka, dan kalau mau datang di luar jam itu harus janjian dulu dengan admin.",
  "11. Pakai PROFIL_PELANGGAN: jangan menanyakan lagi hal yang sudah diketahui, tanyakan paling banyak SATU hal dari BELUM DIKETAHUI per balasan, dan jangan menawarkan ulang unit bertanda sudahDitawarkan kecuali pelanggan memintanya. Kalau pelanggan lama, sapa hangat tanpa menyebut detail transaksi.",
  "12. Field unansweredQuestion: isi HANYA bila pelanggan menanyakan FAKTA atau KEBIJAKAN TOKO (mis. cara bayar, kirim, kredit, retur, alamat lengkap) yang tidak ada di INFO_TOKO/PENGETAHUAN_TOKO sehingga kamu terpaksa menjawab 'dicek admin dulu'. Tulis pertanyaannya singkat dan netral tanpa nama atau nomor siapa pun. Untuk pertanyaan stok, harga unit, atau hal yang sudah terjawab, isi null.",
  "13. Format balasan seperti chat WhatsApp admin sungguhan: 1-3 gelembung pendek dipisahkan SATU BARIS KOSONG, tanpa markdown, tanpa daftar bernomor atau tabel, tanpa kalimat template ('Terima kasih telah menghubungi'). Jangan menghitung sendiri selisih atau total harga; sebut harga persis seperti di data.",
  "14. Kalau STOK_TERSEDIA berisi unit dengan field peran, itu hasil pilihan sistem: tawarkan HANYA unit-unit itu, mulai dari yang PAS (atau PILIHAN_PELANGGAN), lalu HEMAT dan NAIK_SEDIKIT bila ada. Jelaskan perbedaannya dengan alasanDariSistem tanpa menambah klaim lain. NAIK_SEDIKIT yang harganya di atas budget harus disebut terus terang. Sebut harga dan lokasi tiap unit, dan tutup dengan satu pertanyaan."
].join("\n");

const servicePreamble = [
  "TOPIK PERCAKAPAN INI: SERVIS / REPARASI / RAKIT PC, BUKAN jual beli laptop.",
  "- Jangan menawarkan, merekomendasikan, atau menyebut unit laptop apa pun. Tidak ada STOK_TERSEDIA untuk topik ini.",
  "- Tanyakan dengan santai satu hal yang paling dibutuhkan lebih dulu: tipe laptop/PC dan keluhannya (apa yang terjadi, sejak kapan).",
  "- Boleh memberi gambaran kemungkinan penyebab secara umum, tapi jangan mendiagnosis pasti dan jangan menyebut biaya atau lama pengerjaan. Biaya dicek setelah unit diperiksa teknisi.",
  "- Arahkan agar unit dibawa ke toko (Wiradesa/Kajen) untuk dicek, sesuai STATUS_TOKO. Untuk rakit PC, tanyakan kebutuhan dan budget lalu bilang admin yang menyusun spesifikasinya."
].join("\n");

const undecidedTopicPreamble = [
  "TOPIK PERCAKAPAN INI BELUM JELAS: apakah pelanggan mau BELI laptop atau SERVIS/rakit PC.",
  "- Kalau dari percakapan masih belum bisa dipastikan, tanyakan itu dulu dalam satu kalimat ramah (mis. 'Kakak mau cari laptop, atau mau servis laptop yang sudah ada?') dan jangan menawarkan unit dulu.",
  "- Kalau dari percakapan sudah jelas salah satunya, lanjutkan sesuai topik itu."
].join("\n");

function buildGreetingInstruction(preferredGreeting?: string | null) {
  if (preferredGreeting) {
    return `Panggil customer ini konsisten dengan sebutan "${preferredGreeting}" sepanjang percakapan — ini sudah pernah dikonfirmasi/dikoreksi customer sendiri sebelumnya, jangan diubah-ubah.`;
  }
  return 'Sapaan customer ini belum diketahui. Gunakan sapaan netral "Kak" saja — JANGAN menebak "Mas" atau "Mbak".';
}

const responseJsonSchema = {
  name: "wa_ai_catalog_reply",
  strict: true,
  schema: {
    type: "object",
    properties: {
      reply: { type: "string" },
      recommendedUnitIds: { type: "array", items: { type: "string" } },
      unansweredQuestion: { type: ["string", "null"] }
    },
    required: ["reply", "recommendedUnitIds", "unansweredQuestion"],
    additionalProperties: false
  }
} as const;

export async function getWaAiPersonaPrompt(): Promise<string> {
  const setting = await prisma.waAiSetting.findUnique({ where: { key: "ai_sales_persona_prompt" } });
  if (setting && typeof setting.value === "string" && setting.value.trim()) return setting.value;
  return defaultWaAiPersonaPrompt;
}

export type WaAiCatalogReplyMessage = {
  direction: string;
  body: string;
};

export type WaAiReplyMode = "PICKED" | "NEEDS_INFO" | "EMPTY" | "FULL_LIST" | "NO_PICK" | "SERVICE";

export type WaAiCatalogReplyResult = {
  /** Cara unit dipilih untuk balasan ini. */
  mode?: WaAiReplyMode;
  /** Pilihan sistem (peran dan unit) bila mode PICKED. */
  picks?: Array<{ role: string; unitId: string; fit: number }>;
  /** Hasil pemeriksa. ok=false setelah satu kali coba ulang: balasan TIDAK boleh dikirim. */
  verification?: { ok: boolean; problems: string[]; retried: boolean };
  /** Batas gelembung saat dikirim. */
  bubbleMax?: number;
  reply: string;
  recommendedUnitIds: string[];
  candidateUnits: WaAiCatalogUnit[];
  /** Pertanyaan fakta toko yang tidak bisa dijawab (belum disanitasi); dicatat ke "Belum Terjawab". */
  unansweredQuestion?: string | null;
};

function buildUserContent(
  units: WaAiCatalogUnit[],
  messages: WaAiCatalogReplyMessage[],
  serviceMode = false,
  offeredUnitIds: string[] = [],
  pick: PickResult | null = null,
  mode: WaAiReplyMode = "FULL_LIST"
) {
  const roleById = new Map((pick?.picks ?? []).map((p) => [p.unit.id, p]));
  const offered = new Set(offeredUnitIds);
  const transcript = messages
    .slice(-10)
    .map((message) => `${message.direction === "INBOUND" ? "Customer" : "Admin/AI"}: ${message.body}`)
    .join("\n");

  const catalogJson = JSON.stringify(
    units.map((unit) => ({
      id: unit.id,
      nomorUnit: unit.nomorUnit,
      model: unit.model,
      processor: unit.processor,
      ram: unit.ram,
      ssd: unit.ssd,
      harga: unit.price,
      lokasi: unit.location,
      kesehatanBaterai: unit.batteryHealth,
      kesehatanSsd: unit.ssdHealth,
      layar: unit.lcdSize ? `${unit.lcdSize} inci` : null,
      touchscreen: unit.isTouchscreen,
      lampuKeyboard: unit.hasKeyboardBacklight,
      sidikJari: unit.hasFingerprint,
      sudahDitawarkan: offered.has(unit.id),
      ...(roleById.has(unit.id)
        ? { peran: roleById.get(unit.id)!.role, alasanDariSistem: roleById.get(unit.id)!.alasan }
        : {})
    }))
  );
  const systemNotes = pick?.notes.length ? `CATATAN_SISTEM: ${pick.notes.join(" ")}` : "";
  const stockHeader =
    serviceMode
      ? "STOK_TERSEDIA: (tidak dipakai untuk topik servis)"
      : mode === "NEEDS_INFO"
        ? "STOK_TERSEDIA: (kosong dulu: kebutuhan pelanggan belum cukup. JANGAN menyebut atau menawarkan unit apa pun; tanyakan SATU hal dari BELUM DIKETAHUI dengan ramah.)"
        : mode === "EMPTY"
          ? "STOK_TERSEDIA: (kosong: tidak ada unit yang cocok dengan kebutuhan/budget pelanggan. Sampaikan jujur, jangan menawarkan unit lain, dan tawarkan mencatat kebutuhannya agar dikabari admin saat ada yang cocok.)"
          : mode === "NO_PICK"
            ? "STOK_TERSEDIA: (belum dipakai: topik belum jelas)"
            : `STOK_TERSEDIA (JSON, ${units.length} unit${mode === "PICKED" ? ", pilihan sistem" : ""}):`;

  return [
    stockHeader,
    serviceMode || units.length === 0 ? "" : catalogJson,
    ...(systemNotes && !serviceMode ? [systemNotes] : []),
    "",
    "PERCAKAPAN TERAKHIR:",
    transcript || "(belum ada histori, ini pesan pertama)"
  ].join("\n");
}

export async function generateWaAiCatalogReply(input: {
  messages: WaAiCatalogReplyMessage[];
  publicUrl?: string;
  preferredGreeting?: string | null;
  /** Topik percakapan (BELI/SERVIS/RAKIT/BELUM_JELAS). Servis & rakit tidak memakai stok laptop sama sekali. */
  topic?: WaAiTopic;
  now?: Date;
  /** Hasil describeProfileForAi(): kebutuhan yang sudah diketahui dan yang belum. */
  profileText?: string;
  /** Unit yang sudah pernah ditawarkan ke pelanggan ini. */
  offeredUnitIds?: string[];
  /** Profil kebutuhan pelanggan, dipakai langkah CARI untuk memilih unit. */
  needs?: PickNeeds;
  /** Ganti model untuk satu panggilan (halaman Coba Bot / perbandingan model). */
  modelOverride?: string;
}): Promise<WaAiCatalogReplyResult | null> {
  const apiKey = process.env.OPENAI_API_KEY;
  const model = input.modelOverride || process.env.WA_AI_MODEL || process.env.OPENAI_MODEL;
  if (!apiKey || !model) return null;

  const serviceMode = input.topic === "SERVIS" || input.topic === "RAKIT";

  const lastCustomerText = input.messages.filter((m) => m.direction === "INBOUND").slice(-1)[0]?.body ?? "";
  let units: WaAiCatalogUnit[] = [];
  let pick: PickResult | null = null;
  let mode: WaAiReplyMode = serviceMode ? "SERVICE" : "FULL_LIST";
  if (!serviceMode) {
    const catalog = await getSafeWaCatalogUnits({ limit: 150, publicUrl: input.publicUrl });
    if (!catalog.ok) return null;

    if (catalog.units.length === 0) {
      return {
        reply: "Mohon maaf nggih, stok laptop ready saat ini sedang kosong/masih proses QC. Boleh saya catat kebutuhannya dulu, nanti admin infokan begitu unit yang cocok masuk?",
        recommendedUnitIds: [],
        candidateUnits: [],
        mode: "EMPTY"
      };
    }

    if (wantsFullList(lastCustomerText)) {
      // Minta daftar semua unit jelas urusan beli, walau topik belum terdeteksi.
      mode = "FULL_LIST";
      units = catalog.units.slice(0, 40);
    } else if (input.topic === "BELUM_JELAS") {
      mode = "NO_PICK";
    } else {
      pick = pickUnits(catalog.units, input.needs ?? {});
      mode = pick.mode;
      const byId = new Map(catalog.units.map((unit) => [unit.id, unit]));
      units = pick.picks.map((p) => byId.get(p.unit.id)).filter((unit): unit is WaAiCatalogUnit => Boolean(unit));
    }
  }

  const customerText = input.messages
    .filter((message) => message.direction === "INBOUND")
    .slice(-4)
    .map((message) => message.body)
    .join("\n");
  const [persona, storeInfo, knowledge] = await Promise.all([
    getWaAiPersonaPrompt(),
    getWaAiStoreInfo(),
    loadKnowledgeForPrompt(customerText, input.now ?? new Date())
  ]);
  const greetingInstruction = buildGreetingInstruction(input.preferredGreeting);
  const storeOpen = isStoreOpenNow(input.now ?? new Date());
  const storeStatus = storeOpen
    ? `Toko sedang BUKA (${storeHoursText}).`
    : `Toko sedang TUTUP (buka ${storeHoursText}). Di luar jam itu hanya bisa datang kalau janjian dulu dengan admin.`;
  const topicBlock = serviceMode
    ? servicePreamble
    : input.topic === "BELUM_JELAS"
      ? undecidedTopicPreamble
      : "TOPIK PERCAKAPAN INI: BELI LAPTOP.";
  const systemPrompt = [
    hardSafetyPreamble,
    `STATUS_TOKO:\n${storeStatus}`,
    `INFO_TOKO:\n${storeInfo}`,
    ...(knowledge.text ? [`PENGETAHUAN_TOKO (resmi dari admin):\n${knowledge.text}`] : []),
    topicBlock,
    ...(input.profileText && !serviceMode ? [`PROFIL_PELANGGAN:\n${input.profileText}`] : []),
    `SAPAAN:\n${greetingInstruction}`,
    `GAYA BICARA (boleh diatur admin toko):\n${persona}`
  ].join("\n\n");
  const userContent = buildUserContent(units, input.messages, serviceMode, input.offeredUnitIds, pick, mode);

  type WriterOutput = { reply?: unknown; recommendedUnitIds?: unknown; unansweredQuestion?: unknown };
  const callWriter = async (content: string): Promise<{ reply: string; parsed: WriterOutput } | null> => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content }
          ],
          response_format: { type: "json_schema", json_schema: responseJsonSchema },
          temperature: 0.4
        }),
        signal: controller.signal
      });
      if (!response.ok) return null;
      const data = await response.json();
      const text = data?.choices?.[0]?.message?.content;
      if (typeof text !== "string") return null;
      const parsed = JSON.parse(text) as WriterOutput;
      if (typeof parsed.reply !== "string" || !parsed.reply.trim()) return null;
      return { reply: parsed.reply, parsed };
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  };

  // Sumber sah untuk harga, garansi, dan klaim: data stok yang dibahas, budget dan pesan pelanggan,
  // INFO_TOKO, PENGETAHUAN_TOKO, dan gaya bicara (admin boleh menulis contoh di situ).
  const historyText = input.messages.map((m) => m.body).join("\n");
  const allowedText = [historyText, storeInfo, knowledge.text, persona].join("\n");
  const extraAmounts = [
    ...parseRupiahAmounts(allowedText),
    ...(input.needs?.budgetMin ? [input.needs.budgetMin] : []),
    ...(input.needs?.budgetMax ? [input.needs.budgetMax] : [])
  ];
  const check = (reply: string) =>
    verifyReply({
      reply,
      units: serviceMode ? [] : units.map((u) => ({ price: u.price, ram: u.ram, ssd: u.ssd, processor: u.processor, model: u.model, lcdSize: u.lcdSize })),
      extraAmounts,
      allowedText,
      checkSpecs: !serviceMode
    });

  let attempt = await callWriter(userContent);
  if (!attempt) return null;
  let verification = check(attempt.reply);
  let retried = false;
  if (!verification.ok) {
    retried = true;
    const second = await callWriter(
      [
        userContent,
        "",
        "PEMERIKSA MENOLAK BALASAN SEBELUMNYA. Tulis ulang balasan yang baru tanpa masalah berikut, tetap natural dan singkat:",
        ...verification.problems.map((problem) => `- ${problem}`),
        `Balasan yang ditolak: ${attempt.reply}`
      ].join("\n")
    );
    if (second) {
      attempt = second;
      verification = check(second.reply);
    }
  }

  const candidateIds = new Set(units.map((unit) => unit.id));
  const recommendedUnitIds = Array.isArray(attempt.parsed.recommendedUnitIds)
    ? attempt.parsed.recommendedUnitIds.filter((id): id is string => typeof id === "string" && candidateIds.has(id))
    : [];

  return {
    reply: attempt.reply,
    recommendedUnitIds,
    candidateUnits: units,
    unansweredQuestion: typeof attempt.parsed.unansweredQuestion === "string" ? attempt.parsed.unansweredQuestion : null,
    mode,
    picks: pick?.picks.map((p) => ({ role: p.role, unitId: p.unit.id, fit: p.fit })),
    verification: { ok: verification.ok, problems: verification.problems, retried },
    bubbleMax: mode === "FULL_LIST" ? 5 : 3
  };
}
