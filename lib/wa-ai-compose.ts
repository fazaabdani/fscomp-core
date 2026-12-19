/**
 * Langkah PERIKSA dan KIRIM (logika murni): memeriksa balasan AI terhadap fakta yang diberikan,
 * memecah balasan jadi gelembung WhatsApp, dan menghitung jeda mengetik.
 */

// ---------- KIRIM ----------

/**
 * Pecah balasan jadi 1-3 gelembung. Pemisah utama baris kosong (penulis diminta begitu); satu blok
 * panjang dipecah di batas kalimat. Gelembung berlebih digabung ke yang terakhir.
 */
export function splitBubbles(reply: string, max = 3): string[] {
  const text = reply.replace(/\r/g, "").trim();
  if (!text) return [];
  let parts = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  if (parts.length === 1 && parts[0].length > 320) {
    const sentences = parts[0].match(/[^.!?\n]+[.!?]*\s*/g)?.map((s) => s.trim()).filter(Boolean) ?? [parts[0]];
    const half = Math.ceil(parts[0].length / 2);
    let acc = "";
    const out: string[] = [];
    for (const s of sentences) {
      if (acc && acc.length + s.length > half && out.length === 0) {
        out.push(acc.trim());
        acc = s;
      } else acc = acc ? `${acc} ${s}` : s;
    }
    if (acc) out.push(acc.trim());
    parts = out;
  }
  if (parts.length > max) {
    const head = parts.slice(0, max - 1);
    parts = [...head, parts.slice(max - 1).join("\n\n")];
  }
  return parts;
}

/** Jeda "sedang mengetik" sebelum gelembung berikutnya (ms). */
export function typingDelayMs(text: string): number {
  return Math.min(4500, Math.max(900, 500 + text.length * 30));
}

// ---------- PERIKSA ----------

/** Semua nominal rupiah yang tersirat di teks: Rp4.500.000, 4,5 jt, 4.5 juta, 150rb, 4.500.000. */
export function parseRupiahAmounts(text: string): number[] {
  const t = text.toLowerCase();
  const found: number[] = [];
  const num = (raw: string) => Number(raw.replace(",", "."));

  for (const m of Array.from(t.matchAll(/(\d+(?:[.,]\d+)?)\s*(?:jt|juta)\b/g))) found.push(Math.round(num(m[1]) * 1_000_000));
  for (const m of Array.from(t.matchAll(/(\d+(?:[.,]\d+)?)\s*(?:rb|ribu)\b/g))) found.push(Math.round(num(m[1]) * 1_000));
  // Pemisah ribuan titik. Tanpa \b di depan: "rp1.000.000" (tanpa spasi) tetap terbaca.
  for (const m of Array.from(t.matchAll(/(?:^|[^\d])(\d{1,3}(?:\.\d{3}){1,3})(?!\d)/g))) found.push(Number(m[1].replace(/\./g, "")));
  for (const m of Array.from(t.matchAll(/rp\.?\s*(\d{4,9})\b/g))) found.push(Number(m[1]));
  return Array.from(new Set(found.filter((n) => n >= 1000)));
}

function amountAllowed(amount: number, allowed: number[]): boolean {
  return allowed.some((a) => Math.abs(a - amount) <= Math.max(1000, a * 0.015));
}

function specTokens(text: string): { storage: string[]; cpu: string[]; inch: string[] } {
  const t = text.toLowerCase();
  const storage = Array.from(t.matchAll(/(\d+(?:[.,]\d+)?)\s*(gb|tb)\b/g)).map((m) => `${m[1].replace(",", ".")}${m[2]}`);
  const cpu = Array.from(t.matchAll(/\b(?:core\s*)?(i[3579])\b|\bryzen\s?([3579])\b/g)).map((m) => (m[1] ? m[1] : `ryzen${m[2]}`));
  const inch = Array.from(t.matchAll(/\b(1[1-7](?:[.,]\d)?)\s*(?:inch|inci|in\b|")/g)).map((m) => m[1].replace(",", "."));
  return { storage, cpu, inch };
}

export type VerifyInput = {
  reply: string;
  /** Unit yang boleh dibahas pada balasan ini (hasil CARI atau daftar stok). Kosong = tanpa pemeriksaan spesifikasi unit. */
  units: Array<{ price: number; ram: string; ssd: string; processor: string; model: string; lcdSize?: string | null }>;
  /** Nominal lain yang sah: budget pelanggan, angka di pesan pelanggan, angka di INFO_TOKO/PENGETAHUAN_TOKO. */
  extraAmounts: number[];
  /** Gabungan teks sah selain unit: pesan pelanggan, INFO_TOKO, PENGETAHUAN_TOKO (untuk garansi, diskon, dll.). */
  allowedText: string;
  /** Periksa ukuran penyimpanan, prosesor, dan layar yang disebut. Default: hanya bila ada unit. Matikan untuk topik servis. */
  checkSpecs?: boolean;
};

export type VerifyResult = { ok: boolean; problems: string[] };

const discountWords = ["diskon", "potongan", "cashback", "gratis ongkir", "free ongkir"];
const promiseStock = /\b(pasti|dijamin|dipastikan)\s+(ready|ada|tersedia|stok)|\bstok(nya)?\s+(pasti|dijamin)\b/;
const promiseNego = /\b(bisa|boleh|dapat|kami kasih|saya kasih|dikasih)\s+(kurang|turun|nego|ditawar|dikurangi|diskon)\b/;

/**
 * Periksa balasan sebelum dikirim. Tujuan: harga, spesifikasi, garansi, dan janji tidak dikarang.
 * Ini pagar tambahan di atas aturan prompt, bukan pengganti.
 */
export function verifyReply(input: VerifyInput): VerifyResult {
  const problems: string[] = [];
  const reply = input.reply;
  const lower = reply.toLowerCase();
  const allowedLower = input.allowedText.toLowerCase();

  // 1. nominal harga
  const allowedAmounts = [...input.units.map((u) => u.price), ...input.extraAmounts];
  for (const amount of parseRupiahAmounts(reply)) {
    if (!amountAllowed(amount, allowedAmounts)) {
      problems.push(`Nominal Rp${amount.toLocaleString("id-ID")} tidak ada di data stok, pesan pelanggan, atau info toko. Hapus atau pakai angka yang ada.`);
    }
  }

  // 2. janji stok pasti dan janji turun harga
  if (promiseStock.test(lower)) problems.push("Jangan menjanjikan stok pasti; sampaikan stok fisik dicek admin dulu.");
  if (promiseNego.test(lower)) problems.push("Jangan menjanjikan bisa kurang/nego/diskon; harga diputuskan admin.");

  // 3. diskon dan sejenisnya hanya bila tertulis di sumber sah
  for (const word of discountWords) {
    if (lower.includes(word) && !allowedLower.includes(word)) problems.push(`Kata "${word}" tidak tertulis di info toko; hapus.`);
  }

  // 4. masa garansi harus sama dengan yang tertulis
  for (const m of Array.from(lower.matchAll(/garansi[^.\n]{0,40}?(\d+)\s*(hari|minggu|bulan|tahun)/g))) {
    const phrase = `${m[1]} ${m[2]}`;
    if (!allowedLower.includes(phrase) && !allowedLower.includes(`${m[1]}${m[2]}`)) {
      problems.push(`Masa garansi "${phrase}" tidak tertulis di info toko; pakai yang tertulis atau katakan dicek admin.`);
    }
  }

  // 5. spesifikasi unit (hanya bila ada daftar unit)
  if (input.checkSpecs ?? input.units.length > 0) {
    const allowedSpecText = [
      ...input.units.map((u) => `${u.ram} ${u.ssd} ${u.processor} ${u.model} ${u.lcdSize ?? ""}`),
      input.allowedText
    ].join(" ");
    const allowed = specTokens(allowedSpecText);
    const used = specTokens(reply);
    for (const s of used.storage) {
      if (!allowed.storage.includes(s)) problems.push(`Ukuran ${s.toUpperCase()} tidak ada pada unit yang dibahas.`);
    }
    for (const c of used.cpu) {
      if (!allowed.cpu.includes(c)) problems.push(`Prosesor ${c} tidak ada pada unit yang dibahas.`);
    }
    for (const i of used.inch) {
      if (!allowed.inch.includes(i)) problems.push(`Layar ${i} inci tidak ada pada unit yang dibahas.`);
    }
  }

  return { ok: problems.length === 0, problems: Array.from(new Set(problems)).slice(0, 6) };
}
