/**
 * Profil kebutuhan pelanggan WA dan deteksi asal chat. Murni (tanpa database/jaringan) supaya
 * bisa diuji dengan `npm run test:wa-ai`. Tidak boleh meng-import modul lain.
 *
 * Profil dipelajari dari chat dengan aturan kata, bukan AI: murah, bisa diprediksi, dan tidak
 * mengirim data pelanggan ke luar. AI hanya MEMBACA hasilnya (describeProfileForAi).
 */

export type WaCustomerProfile = {
  budgetMin?: number;
  budgetMax?: number;
  usage?: string[];
  brands?: string[];
  screen?: string;
  touchscreen?: boolean;
  /** Nomor unit dari tautan katalog ("Saya tertarik dengan Unit 29-B5 ..."). */
  interestUnit?: string;
  offeredUnitIds?: string[];
  objections?: string[];
  /** Pelanggan minta tidak dihubungi lagi: tidak ada follow-up otomatis. */
  noFollowUp?: boolean;
  updatedAt?: string;
};

export type WaProfileSignals = Omit<WaCustomerProfile, "offeredUnitIds" | "updatedAt">;

const MAX_LIST = 6;
const MAX_OFFERED = 12;
const MIN_BUDGET = 300_000;
const MAX_BUDGET = 100_000_000;

function plausibleBudget(value: number) {
  return Number.isFinite(value) && value >= MIN_BUDGET && value <= MAX_BUDGET;
}

function toNumber(raw: string) {
  return Number(raw.replace(",", "."));
}

/** Budget dari kalimat: "4 jt", "4,5 juta", "3-4 jutaan", "maks 5jt", "di atas 6 juta", "Rp 4.500.000", "900rb". */
export function extractBudget(message: string): { min?: number; max?: number } | null {
  const text = message.toLowerCase();
  const juta = "(?:jutaan|juta|jtan|jt)";

  // Rentang: "3-4 juta", "3 jt sampai 4 jt", "4 s/d 5 juta"
  const range = text.match(
    new RegExp(`(\\d{1,3}(?:[.,]\\d)?)\\s*${juta}?\\s*(?:-|–|sampai|s/d|sd|hingga)\\s*(\\d{1,3}(?:[.,]\\d)?)\\s*${juta}\\b`)
  );
  if (range) {
    const a = toNumber(range[1]) * 1_000_000;
    const b = toNumber(range[2]) * 1_000_000;
    const [min, max] = a <= b ? [a, b] : [b, a];
    if (plausibleBudget(min) && plausibleBudget(max)) return { min, max };
  }

  const single = text.match(new RegExp(`(\\d{1,3}(?:[.,]\\d)?)\\s*${juta}\\b`));
  if (single) {
    const value = toNumber(single[1]) * 1_000_000;
    if (plausibleBudget(value)) {
      const before = text.slice(Math.max(0, (single.index ?? 0) - 18), single.index ?? 0);
      if (/(di ?atas|minimal|min\b|lebih dari|>)\s*$/.test(before)) return { min: value };
      return { max: value };
    }
  }

  const rupiah = text.match(/(?:rp\.?\s*)?(\d{1,3}(?:\.\d{3}){2})\b/);
  if (rupiah) {
    const value = Number(rupiah[1].replace(/\./g, ""));
    if (plausibleBudget(value)) return { max: value };
  }

  const ribu = text.match(/\b(\d{3,4})\s*(?:rb|ribu)\b/);
  if (ribu) {
    const value = Number(ribu[1]) * 1000;
    if (plausibleBudget(value)) return { max: value };
  }

  return null;
}

const usagePatterns: Array<[string, RegExp]> = [
  ["kuliah", /\b(kuliah|kampus|skripsi|mahasiswa|tugas kuliah)\b/],
  ["sekolah", /\b(sekolah|smp|sma|smk|anak sekolah|pelajar|belajar online)\b/],
  ["kantor", /\b(kantor|kerja|office|administrasi|ngetik|excel|laporan|ms word)\b/],
  ["gaming", /\b(gaming|game|gamer|main game|ngegame)\b/],
  ["desain/editing", /\b(desain|design|coreldraw|photoshop|editing|edit video|premiere|render|autocad)\b/],
  ["coding", /\b(coding|ngoding|programming|programmer)\b/],
  ["jualan online", /\b(jualan|olshop|online shop|live shopping|toko online)\b/],
  ["meeting online", /\b(zoom|meeting|rapat online|google meet)\b/]
];

const brandPatterns: Array<[string, RegExp]> = [
  ["Asus", /\basus\b|\bvivobook\b|\bzenbook\b|\brog\b/],
  ["Lenovo", /\blenovo\b|\bideapad\b|\bloq\b/],
  ["ThinkPad", /\bthinkpad\b/],
  ["HP", /\blaptop hp\b|\bhp (?:pavilion|probook|elitebook|envy|spectre|omen|victus|stream)\b/],
  ["Acer", /\bacer\b|\baspire\b|\bnitro\b|\bswift\b/],
  ["Dell", /\bdell\b|\blatitude\b|\binspiron\b/],
  ["MSI", /\bmsi\b/],
  ["Axioo", /\baxioo\b/],
  ["MacBook", /\bmacbook\b|\bapple\b/]
];

const objectionPatterns: Array<[string, RegExp]> = [
  ["harga", /\b(mahal|kemahalan|terlalu mahal)\b/],
  ["ragu kondisi", /\b(takut|khawatir|ragu|tidak percaya|nggak percaya)\b/],
  ["baterai", /\bbaterai\b/],
  ["cicilan", /\b(cicil\w*|kredit|tempo)\b/],
  ["pengiriman", /\b(kirim\w*|ongkir|luar kota|cod)\b/]
];

function pushUnique(list: string[] | undefined, items: string[], max = MAX_LIST) {
  const out = [...(list ?? [])];
  for (const item of items) if (!out.includes(item)) out.push(item);
  return out.slice(-max);
}

/** Sinyal kebutuhan dari satu pesan (atau gabungan gelembung). Kosong = tidak ada yang bisa dipelajari. */
export function extractProfileSignals(message: string): WaProfileSignals {
  const text = message.toLowerCase();
  const signals: WaProfileSignals = {};

  const budget = extractBudget(message);
  if (budget?.min !== undefined) signals.budgetMin = budget.min;
  if (budget?.max !== undefined) signals.budgetMax = budget.max;

  const usage = usagePatterns.filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
  if (usage.length > 0) signals.usage = usage;

  const brands = brandPatterns.filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
  if (brands.length > 0) signals.brands = brands;

  const screen = text.match(/\b(1[1-7](?:[.,]\d)?)\s*(?:inch|inci|in\b|")/);
  if (screen) signals.screen = screen[1].replace(",", ".");

  if (/touch ?screen|layar sentuh|layar touch/.test(text)) signals.touchscreen = true;

  const interest = message.match(/tertarik dengan unit\s+([A-Za-z0-9.-]+)/i);
  if (interest) signals.interestUnit = interest[1];

  const objections = objectionPatterns.filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
  if (objections.length > 0) signals.objections = objections;

  return signals;
}

export function parseProfile(value: unknown): WaCustomerProfile {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const raw = value as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  const strs = (v: unknown, max: number) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(-max) : undefined;
  return {
    budgetMin: num(raw.budgetMin),
    budgetMax: num(raw.budgetMax),
    usage: strs(raw.usage, MAX_LIST),
    brands: strs(raw.brands, MAX_LIST),
    screen: typeof raw.screen === "string" ? raw.screen : undefined,
    touchscreen: raw.touchscreen === true ? true : undefined,
    interestUnit: typeof raw.interestUnit === "string" ? raw.interestUnit : undefined,
    offeredUnitIds: strs(raw.offeredUnitIds, MAX_OFFERED),
    objections: strs(raw.objections, MAX_LIST),
    noFollowUp: raw.noFollowUp === true ? true : undefined,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : undefined
  };
}

/** Gabungkan sinyal baru ke profil lama. Budget/layar terbaru menang; daftar ditambah tanpa duplikat. */
export function mergeProfile(previous: WaCustomerProfile, signals: WaProfileSignals, now: Date): WaCustomerProfile {
  const next: WaCustomerProfile = { ...previous };

  if (signals.budgetMin !== undefined || signals.budgetMax !== undefined) {
    // Budget baru menggantikan seluruh budget lama: pelanggan merevisi angkanya.
    next.budgetMin = signals.budgetMin;
    next.budgetMax = signals.budgetMax;
  }
  if (signals.usage) next.usage = pushUnique(previous.usage, signals.usage);
  if (signals.brands) next.brands = pushUnique(previous.brands, signals.brands);
  if (signals.screen) next.screen = signals.screen;
  if (signals.touchscreen) next.touchscreen = true;
  if (signals.interestUnit) next.interestUnit = signals.interestUnit;
  if (signals.objections) next.objections = pushUnique(previous.objections, signals.objections);

  const changed = JSON.stringify({ ...next, updatedAt: undefined }) !== JSON.stringify({ ...previous, updatedAt: undefined });
  if (changed) next.updatedAt = now.toISOString();
  return next;
}

export function addOfferedUnits(profile: WaCustomerProfile, unitIds: string[], now: Date): WaCustomerProfile {
  if (unitIds.length === 0) return profile;
  const offered = pushUnique(profile.offeredUnitIds, unitIds, MAX_OFFERED);
  return { ...profile, offeredUnitIds: offered, updatedAt: now.toISOString() };
}

export function formatRupiahShort(value: number) {
  if (value >= 1_000_000) {
    const juta = value / 1_000_000;
    return `Rp${Number.isInteger(juta) ? juta : juta.toFixed(1).replace(".", ",")} jt`;
  }
  return `Rp${Math.round(value / 1000)} rb`;
}

function budgetText(profile: WaCustomerProfile) {
  const { budgetMin: min, budgetMax: max } = profile;
  if (min !== undefined && max !== undefined) return `${formatRupiahShort(min)} - ${formatRupiahShort(max)}`;
  if (max !== undefined) return `maksimal ${formatRupiahShort(max)}`;
  if (min !== undefined) return `minimal ${formatRupiahShort(min)}`;
  return null;
}

/** Satu baris ringkas untuk Telegram dan dashboard. Kosong bila belum ada yang diketahui. */
export function profileSummaryLine(profile: WaCustomerProfile): string {
  const parts: string[] = [];
  const budget = budgetText(profile);
  if (budget) parts.push(`budget ${budget}`);
  if (profile.usage?.length) parts.push(profile.usage.join("/"));
  if (profile.brands?.length) parts.push(profile.brands.join("/"));
  if (profile.screen) parts.push(`${profile.screen} inch`);
  if (profile.touchscreen) parts.push("touchscreen");
  if (profile.interestUnit) parts.push(`tertarik Unit ${profile.interestUnit}`);
  if (profile.objections?.length) parts.push(`keberatan: ${profile.objections.join(", ")}`);
  return parts.join(" · ");
}

/**
 * Teks untuk prompt AI: apa yang SUDAH diketahui (jangan ditanya ulang) dan yang BELUM
 * (tanyakan paling banyak satu). Hanya kebutuhan, tanpa nama/nomor pelanggan.
 */
export function describeProfileForAi(
  profile: WaCustomerProfile,
  extras: { returningCustomer?: { purchases: number } | null; mood?: WaMood } = {}
): string {
  const known: string[] = [];
  const budget = budgetText(profile);
  if (budget) known.push(`budget ${budget}`);
  if (profile.usage?.length) known.push(`untuk ${profile.usage.join(", ")}`);
  if (profile.brands?.length) known.push(`merek diminati ${profile.brands.join(", ")}`);
  if (profile.screen) known.push(`layar ${profile.screen} inch`);
  if (profile.touchscreen) known.push("ingin touchscreen");
  if (profile.interestUnit) known.push(`bertanya Unit ${profile.interestUnit} dari katalog`);
  if (profile.objections?.length) known.push(`keberatan soal ${profile.objections.join(", ")}`);

  const missing: string[] = [];
  if (!budget) missing.push("budget");
  if (!profile.usage?.length) missing.push("pemakaian utama");

  const lines = [
    extras.returningCustomer
      ? `Pelanggan lama: sudah ${extras.returningCustomer.purchases}x beli di FS Comp. Sapa hangat, jangan sebut detail transaksi.`
      : "Pelanggan baru (belum ada riwayat beli).",
    known.length ? `SUDAH DIKETAHUI (jangan ditanyakan lagi): ${known.join("; ")}.` : "Belum ada kebutuhan yang tercatat.",
    missing.length
      ? `BELUM DIKETAHUI: ${missing.join(", ")}. Tanyakan SATU saja yang paling perlu, jangan semuanya sekaligus.`
      : "Kebutuhan inti sudah lengkap: langsung tawarkan pilihan, jangan menanya ulang."
  ];
  const guidance = extras.mood ? moodGuidance(extras.mood) : null;
  if (guidance) lines.push(guidance);
  return lines.join("\n");
}

// ---------- asal chat ----------

export type WaLeadSourceRule = { source: string; contains: string[] };

/** Kosakata sama dengan Sale.leadSource (app/sales/LeadSourceSubmit.tsx). */
export const waLeadSourceLabels: Record<string, string> = {
  KATALOG: "Katalog online",
  WHATSAPP: "WhatsApp langsung",
  INSTAGRAM: "Instagram",
  TIKTOK_FB: "TikTok / Facebook",
  IKLAN_META: "Iklan Meta",
  TOKO: "Datang ke toko",
  MARKETPLACE: "Marketplace",
  REFERRAL: "Teman / referral",
  LAINNYA: "Lainnya"
};

/**
 * Aturan bawaan. Urutan penting: yang paling pasti dulu. Tautan katalog mengisi teks pesan
 * otomatis, jadi hampir pasti. Iklan Meta paling andal bila teks pesan otomatis di iklan
 * memuat kata "iklan" (mis. "Halo FS Comp, saya lihat iklan laptop ..."); bisa ditambah lewat
 * setting `lead_source_rules`.
 */
export const defaultLeadSourceRules: WaLeadSourceRule[] = [
  { source: "KATALOG", contains: ["harga di katalog", "dari katalog", "saya cari pc dengan budget", "dari website"] },
  {
    source: "IKLAN_META",
    contains: ["dari iklan", "lihat iklan", "liat iklan", "iklan facebook", "iklan fb", "iklan instagram", "iklan ig", "[iklan", "#iklan", "kode iklan"]
  },
  { source: "INSTAGRAM", contains: ["dari instagram", "lihat instagram", "dari ig", "lihat di ig"] },
  { source: "TIKTOK_FB", contains: ["dari tiktok", "lihat tiktok", "dari facebook", "lihat di fb"] },
  { source: "REFERRAL", contains: ["direkomendasikan", "disuruh teman", "dikasih tau teman", "rekomendasi teman", "dari teman"] }
];

/** Pola data sumber iklan yang kadang disertakan penyedia WA di muatan mentah (Click-to-WhatsApp). */
const payloadAdMarkers = /ctwa|"referral"|"source_type"\s*:\s*"ad"|fb\.me\/|facebook\.com\/ads|"ad_id"/i;

export function parseLeadSourceRules(value: unknown): WaLeadSourceRule[] | null {
  if (!Array.isArray(value)) return null;
  const rules: WaLeadSourceRule[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const { source, contains } = item as { source?: unknown; contains?: unknown };
    if (typeof source !== "string" || !(source in waLeadSourceLabels) || !Array.isArray(contains)) continue;
    const words = contains.filter((c): c is string => typeof c === "string" && c.trim().length > 1).map((c) => c.toLowerCase().trim());
    if (words.length > 0) rules.push({ source, contains: words });
  }
  return rules.length > 0 ? rules : null;
}

export function detectLeadSource(
  message: string,
  rawPayload: unknown,
  rules: WaLeadSourceRule[] = defaultLeadSourceRules
): { source: string; evidence: string } | null {
  const text = message.toLowerCase();
  for (const rule of rules) {
    const hit = rule.contains.find((word) => text.includes(word));
    if (hit) return { source: rule.source, evidence: `teks "${hit}"` };
  }
  if (rawPayload && typeof rawPayload === "object") {
    let serialized = "";
    try {
      serialized = JSON.stringify(rawPayload);
    } catch {
      serialized = "";
    }
    const marker = serialized.match(payloadAdMarkers);
    if (marker) return { source: "IKLAN_META", evidence: `muatan ${marker[0].slice(0, 40)}` };
  }
  return null;
}

// ---------- pemahaman pesan (hasil AI kecil, divalidasi ketat) ----------

export const waUsageValues: string[] = usagePatterns.map(([name]) => name);
export const waBrandValues: string[] = brandPatterns.map(([name]) => name);
export const waObjectionValues: string[] = objectionPatterns.map(([name]) => name);
export const waTopicValues = ["BELI", "SERVIS", "RAKIT", "BELUM_JELAS"] as const;
export const waMoodValues = ["NETRAL", "SENANG", "RAGU", "KESAL", "BURU"] as const;
export const waHumanReasonValues = ["KESAL", "KOMPLAIN", "NEGO", "BAYAR", "MINTA_ADMIN", "DI_LUAR_KEMAMPUAN"] as const;

export type WaMood = (typeof waMoodValues)[number];
export type WaHumanReason = (typeof waHumanReasonValues)[number];
export type WaUnderstoodTopic = (typeof waTopicValues)[number];

export type WaUnderstanding = {
  topic: WaUnderstoodTopic;
  intent: string;
  mood: WaMood;
  humanReason: WaHumanReason | null;
  signals: WaProfileSignals;
};

/**
 * Intent hasil kata kunci yang "lemah": boleh diganti penilaian AI. Intent berisiko (komplain,
 * refund, klaim garansi, bayar, nego, minta admin) TIDAK pernah diturunkan oleh AI.
 */
export const weakRuleIntents = ["UNKNOWN", "GREETING", "CATALOG", "STOCK_SIMPLE", "ADDRESS", "HOURS"];

const humanReasonToIntent: Record<WaHumanReason, string> = {
  KESAL: "COMPLAINT",
  KOMPLAIN: "COMPLAINT",
  NEGO: "NEGOTIATION",
  BAYAR: "PAYMENT",
  MINTA_ADMIN: "ADMIN_REQUEST",
  DI_LUAR_KEMAMPUAN: "ADMIN_REQUEST"
};

function pickEnum<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

function pickList(value: unknown, allowed: string[]): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) if (typeof item === "string" && allowed.includes(item) && !out.includes(item)) out.push(item);
  return out.slice(0, MAX_LIST);
}

/**
 * Validasi keluaran AI. Semua nilai harus dari daftar tetap atau angka masuk akal; apa pun yang
 * aneh dibuang (bukan dipercaya). null = keluaran tidak bisa dipakai sama sekali.
 */
export function sanitizeUnderstanding(raw: unknown, allowedIntents: readonly string[]): WaUnderstanding | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;

  const topic = pickEnum(r.topic, waTopicValues);
  const intent = typeof r.intent === "string" && allowedIntents.includes(r.intent) ? r.intent : null;
  const mood = pickEnum(r.mood, waMoodValues);
  if (!topic || !intent || !mood) return null;

  const reasonRaw = typeof r.needs_human_reason === "string" ? r.needs_human_reason : "TIDAK";
  const humanReason = pickEnum(reasonRaw, waHumanReasonValues);

  const signals: WaProfileSignals = {};
  const juta = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v * 1_000_000 : undefined);
  const min = juta(r.budget_min_juta);
  const max = juta(r.budget_max_juta);
  if (min !== undefined && plausibleBudget(min)) signals.budgetMin = min;
  if (max !== undefined && plausibleBudget(max)) signals.budgetMax = max;
  if (signals.budgetMin !== undefined && signals.budgetMax !== undefined && signals.budgetMin > signals.budgetMax) {
    delete signals.budgetMin;
  }
  const usage = pickList(r.usage, waUsageValues);
  if (usage.length > 0) signals.usage = usage;
  const brands = pickList(r.brands, waBrandValues);
  if (brands.length > 0) signals.brands = brands;
  if (typeof r.screen_inch === "number" && r.screen_inch >= 11 && r.screen_inch <= 17.5) signals.screen = String(r.screen_inch);
  if (r.touchscreen === true) signals.touchscreen = true;
  const objections = pickList(r.objections, waObjectionValues);
  if (objections.length > 0) signals.objections = objections;

  return { topic, intent, mood, humanReason, signals };
}

/**
 * Gabungkan hasil kata kunci (cepat, pasti) dengan pemahaman AI. Aturan keselamatan:
 *  - AI boleh MENAIKKAN ke admin (marah, nego, bayar, di luar kemampuan), tidak pernah menurunkan.
 *  - AI boleh mengganti intent hanya bila hasil kata kunci lemah (UNKNOWN, sapaan, katalog, ...).
 *  - Angka budget dari kata kunci menang atas tebakan AI.
 */
export function combineUnderstanding(input: {
  ruleIntent: string;
  ruleSignals: WaProfileSignals;
  ai: WaUnderstanding | null;
}): { intent: string; signals: WaProfileSignals; mood: WaMood; aiTopic: WaUnderstoodTopic | null; escalated: boolean } {
  const { ruleIntent, ruleSignals, ai } = input;
  if (!ai) return { intent: ruleIntent, signals: ruleSignals, mood: "NETRAL", aiTopic: null, escalated: false };

  let intent = ruleIntent;
  let escalated = false;
  if (weakRuleIntents.includes(ruleIntent)) {
    if (ai.humanReason) {
      intent = humanReasonToIntent[ai.humanReason];
      escalated = true;
    } else {
      intent = ai.intent;
    }
  }

  const signals: WaProfileSignals = { ...ruleSignals };
  const hasRuleBudget = ruleSignals.budgetMin !== undefined || ruleSignals.budgetMax !== undefined;
  if (!hasRuleBudget) {
    if (ai.signals.budgetMin !== undefined) signals.budgetMin = ai.signals.budgetMin;
    if (ai.signals.budgetMax !== undefined) signals.budgetMax = ai.signals.budgetMax;
  }
  const union = (a?: string[], b?: string[]) => {
    const merged = pushUnique(a, b ?? []);
    return merged.length > 0 ? merged : undefined;
  };
  const usage = union(ruleSignals.usage, ai.signals.usage);
  if (usage) signals.usage = usage;
  const brands = union(ruleSignals.brands, ai.signals.brands);
  if (brands) signals.brands = brands;
  const objections = union(ruleSignals.objections, ai.signals.objections);
  if (objections) signals.objections = objections;
  if (!signals.screen && ai.signals.screen) signals.screen = ai.signals.screen;
  if (!signals.touchscreen && ai.signals.touchscreen) signals.touchscreen = true;

  return {
    intent,
    signals,
    mood: ai.mood,
    aiTopic: ai.topic === "BELUM_JELAS" ? null : ai.topic,
    escalated
  };
}

export function moodGuidance(mood: WaMood): string | null {
  if (mood === "RAGU") {
    return "Suasana pelanggan: ragu. Yakinkan dengan fakta (kondisi unit, garansi, boleh dicek langsung di toko), jangan mendesak.";
  }
  if (mood === "BURU") {
    return "Suasana pelanggan: terburu-buru. Jawab singkat dan langsung ke pilihan, tanpa basa-basi panjang.";
  }
  return null;
}
