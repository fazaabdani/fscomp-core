/**
 * Pusat Pengetahuan bot WA: logika murni (tanpa database, tanpa dependensi) supaya bisa diuji.
 * Penyimpanan ada di wa-ai-knowledge-store.ts.
 *
 * Satu entri = satu fakta/aturan resmi dari admin. Bot hanya boleh menyebut fakta toko dari
 * entri yang AKTIF dan masih berlaku (promo punya tanggal). Pertanyaan yang tidak terjawab
 * dicatat ke "Belum Terjawab" supaya pengetahuan tumbuh dari chat asli.
 */

export const knowledgeCategories = [
  { id: "JAM_LOKASI", label: "Jam buka & lokasi", priority: 1 },
  { id: "GARANSI", label: "Garansi", priority: 2 },
  { id: "BAYAR", label: "Cara bayar", priority: 3 },
  { id: "KIRIM", label: "Kirim / COD / ambil", priority: 4 },
  { id: "NEGO", label: "Nego & harga", priority: 5 },
  { id: "SERVIS", label: "Servis & biaya", priority: 6 },
  { id: "RAKIT", label: "Rakit PC", priority: 7 },
  { id: "RETUR", label: "Retur & tukar", priority: 8 },
  { id: "PROMO", label: "Promo & bonus", priority: 9 },
  { id: "LAIN", label: "Lainnya", priority: 10 }
] as const;

export type WaKnowledgeCategory = (typeof knowledgeCategories)[number]["id"];
export const knowledgeCategoryIds: string[] = knowledgeCategories.map((c) => c.id);
export const knowledgeStatusValues = ["ACTIVE", "DRAFT"] as const;
export type WaKnowledgeStatus = (typeof knowledgeStatusValues)[number];

export type WaKnowledgeEntry = {
  id: string;
  title: string;
  category: string;
  answer: string;
  triggers: string[];
  status: string;
  validFrom: Date | null;
  validUntil: Date | null;
};

export function knowledgeCategoryLabel(id: string): string {
  return knowledgeCategories.find((c) => c.id === id)?.label ?? "Lainnya";
}

function categoryPriority(id: string): number {
  return knowledgeCategories.find((c) => c.id === id)?.priority ?? 99;
}

/** Aktif = status ACTIVE dan hari ini di dalam rentang berlaku (bila diisi). */
export function isKnowledgeActive(entry: WaKnowledgeEntry, now: Date): boolean {
  if (entry.status !== "ACTIVE") return false;
  if (entry.validFrom && now.getTime() < entry.validFrom.getTime()) return false;
  if (entry.validUntil && now.getTime() > entry.validUntil.getTime()) return false;
  return true;
}

export type KnowledgeValidity = "AKTIF" | "DRAF" | "BELUM_MULAI" | "BERAKHIR";
export function knowledgeValidity(entry: WaKnowledgeEntry, now: Date): KnowledgeValidity {
  if (entry.status !== "ACTIVE") return "DRAF";
  if (entry.validFrom && now.getTime() < entry.validFrom.getTime()) return "BELUM_MULAI";
  if (entry.validUntil && now.getTime() > entry.validUntil.getTime()) return "BERAKHIR";
  return "AKTIF";
}

/** "garansi, lama garansi\nklaim" -> ["garansi","lama garansi","klaim"]; maks 12, tiap 2-40 huruf. */
export function parseTriggers(text: string): string[] {
  const out: string[] = [];
  for (const part of text.split(/[,\n;]/)) {
    const t = part.trim().toLowerCase().replace(/\s+/g, " ");
    if (t.length >= 2 && t.length <= 40 && !out.includes(t)) out.push(t);
    if (out.length >= 12) break;
  }
  return out;
}

function normalizeText(text: string): string {
  return ` ${text.toLowerCase().replace(/[^a-z0-9\u00c0-\u024f]+/g, " ").replace(/\s+/g, " ").trim()} `;
}

function matchesTrigger(normalizedQuery: string, trigger: string): boolean {
  const t = normalizeText(trigger);
  if (t.trim().length === 0) return false;
  // Kata pemicu pendek (<=3 huruf) harus kata utuh; yang panjang boleh bagian dari kata (garansi~garansinya).
  return t.trim().length <= 3 ? normalizedQuery.includes(t) : normalizedQuery.includes(t.trimEnd());
}

export type KnowledgeSelection = { text: string; usedIds: string[]; matchedIds: string[]; skipped: number };

/**
 * Pilih entri untuk prompt: yang kata pemicunya cocok dengan chat didahulukan, sisanya menurut
 * urutan kategori, dipotong sesuai batas supaya prompt tidak membengkak.
 */
export function selectKnowledgeForPrompt(
  entries: WaKnowledgeEntry[],
  queryText: string,
  now: Date,
  options: { maxChars?: number; maxEntries?: number; maxAnswerChars?: number } = {}
): KnowledgeSelection {
  const maxChars = options.maxChars ?? 5000;
  const maxEntries = options.maxEntries ?? 30;
  const maxAnswer = options.maxAnswerChars ?? 700;
  const query = normalizeText(queryText);

  const active = entries.filter((e) => isKnowledgeActive(e, now));
  const scored = active.map((entry) => {
    let score = 0;
    for (const trigger of entry.triggers) if (matchesTrigger(query, trigger)) score += 3;
    for (const word of normalizeText(entry.title).trim().split(" ")) {
      if (word.length >= 5 && query.includes(` ${word}`)) score += 1;
    }
    return { entry, score };
  });
  scored.sort((a, b) => b.score - a.score || categoryPriority(a.entry.category) - categoryPriority(b.entry.category) || a.entry.title.localeCompare(b.entry.title));

  const lines: string[] = [];
  const usedIds: string[] = [];
  const matchedIds: string[] = [];
  let chars = 0;
  let skipped = 0;
  for (const { entry, score } of scored) {
    const answer = entry.answer.length > maxAnswer ? `${entry.answer.slice(0, maxAnswer)}...` : entry.answer;
    const until = entry.validUntil
      ? ` (berlaku sampai ${entry.validUntil.toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jakarta" })})`
      : "";
    const line = `- [${knowledgeCategoryLabel(entry.category)}] ${entry.title}: ${answer}${until}`;
    if (usedIds.length >= maxEntries || chars + line.length > maxChars) {
      skipped += 1;
      continue;
    }
    lines.push(line);
    usedIds.push(entry.id);
    if (score > 0) matchedIds.push(entry.id);
    chars += line.length + 1;
  }
  return { text: lines.join("\n"), usedIds, matchedIds, skipped };
}

// ---------- pertanyaan belum terjawab ----------

const fillerWords = new Set(["kak", "ka", "ya", "yaa", "dong", "sih", "nggih", "min", "admin", "mas", "mbak", "pak", "bu", "permisi", "halo", "hai", "gan"]);

/** Kunci pengelompokan: pertanyaan yang sama dengan tulisan beda ("Bisa COD kak?" / "bisa cod ya") jadi satu. */
export function normalizeQuestionKey(question: string): string {
  const words = question
    .toLowerCase()
    .replace(/\[(nomor|email|tautan)\]/g, " ")
    .replace(/[^a-z0-9\u00c0-\u024f]+/g, " ")
    .split(" ")
    .filter((w) => w && !fillerWords.has(w));
  return words.join(" ").slice(0, 100).trim();
}

/**
 * Kemiripan dua kunci pertanyaan (Jaccard atas kata, 0..1). Dipakai menggabungkan pertanyaan yang
 * maksudnya sama tapi kalimatnya beda ("bisa kredit atau cicilan?" ~ "bisa kredit atau cicilan, hubungi nomor").
 * Kunci terlalu pendek (<3 kata) hanya cocok bila persis sama, supaya "bisa kredit" tidak menelan "bisa kirim".
 */
export function questionSimilarity(keyA: string, keyB: string): number {
  if (keyA === keyB) return 1;
  const a = Array.from(new Set(keyA.split(" ").filter(Boolean)));
  const b = Array.from(new Set(keyB.split(" ").filter(Boolean)));
  if (a.length < 3 || b.length < 3) return 0;
  const shared = a.filter((word) => b.includes(word)).length;
  return shared / (a.length + b.length - shared);
}

export const similarQuestionThreshold = 0.6;

/** Cari kunci paling mirip (>= ambang) dari daftar kunci yang ada; null bila tidak ada. */
export function findSimilarQuestionKey(key: string, candidates: string[]): string | null {
  let best: string | null = null;
  let bestScore = 0;
  for (const candidate of candidates) {
    const score = questionSimilarity(key, candidate);
    if (score >= similarQuestionThreshold && score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Bersihkan pertanyaan yang diusulkan AI sebelum disimpan: buang nomor telepon, email, tautan,
 * rapikan spasi, batasi panjang. null = tidak layak dicatat.
 */
export function sanitizeUnansweredQuestion(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let q = raw
    .replace(/https?:\/\/\S+/gi, "[tautan]")
    .replace(/\S+@\S+\.\S+/g, "[email]")
    .replace(/\+?\d[\d\s().-]{6,}\d/g, "[nomor]")
    .replace(/\s+/g, " ")
    .trim();
  if (q.length < 6) return null;
  if (q.length > 160) q = `${q.slice(0, 157)}...`;
  if (normalizeQuestionKey(q).length < 4) return null;
  return q;
}
