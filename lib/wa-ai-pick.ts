/**
 * Langkah CARI: kode (bukan AI) yang memilih unit untuk ditawarkan. AI hanya menyusun kalimat dari
 * unit yang sudah dipilih di sini. Murni tanpa database/dependensi supaya bisa diuji.
 *
 * Aturan: maksimal tiga pilihan dengan peran jelas: PAS (paling cocok dengan kebutuhan dan budget),
 * HEMAT (lebih murah, masih layak), NAIK_SEDIKIT (sedikit di atas budget tapi jelas lebih baik).
 */

export type PickUnit = {
  id: string;
  nomorUnit: string;
  model: string;
  processor: string;
  ram: string;
  ssd: string;
  price: number;
  location: string;
  batteryHealth: number | null;
  ssdHealth: number | null;
  lcdSize?: string | null;
  isTouchscreen?: boolean;
  hasKeyboardBacklight?: boolean;
  hasFingerprint?: boolean;
  isFeatured?: boolean;
};

export type PickNeeds = {
  budgetMin?: number;
  budgetMax?: number;
  usage?: string[];
  brands?: string[];
  screen?: string;
  touchscreen?: boolean;
  interestUnit?: string;
  offeredUnitIds?: string[];
};

export type PickRole = "PAS" | "HEMAT" | "NAIK_SEDIKIT" | "PILIHAN_PELANGGAN";

export type Pick = { role: PickRole; unit: PickUnit; fit: number; alasan: string[]; sudahDitawarkan: boolean };

export type PickResult = {
  /** PICKED = ada pilihan; NEEDS_INFO = kebutuhan belum cukup, bot bertanya dulu; EMPTY = tidak ada unit cocok. */
  mode: "PICKED" | "NEEDS_INFO" | "EMPTY";
  picks: Pick[];
  /** Catatan jujur untuk penulis (mis. tidak ada yang touchscreen, di atas budget). */
  notes: string[];
};

// ---------- parser spesifikasi ----------

export function parseRamGb(ram: string): number {
  const m = ram.match(/(\d+)\s*gb/i);
  return m ? Number(m[1]) : 0;
}

export function parseSsdGb(ssd: string): number {
  const m = ssd.match(/(\d+(?:[.,]\d+)?)\s*(tb|gb)/i);
  if (!m) return 0;
  const n = Number(m[1].replace(",", "."));
  return m[2].toLowerCase() === "tb" ? Math.round(n * 1000) : n;
}

/** Skor CPU kasar 0-100 dari tingkat (i3/i5/i7/Ryzen) dan generasi. 0 = tidak dikenali. */
export function cpuScore(processor: string): number {
  const p = processor.toLowerCase();
  const intel = p.match(/i([3579])[\s-]*(\d{4,5})/);
  if (intel) {
    const tier = Number(intel[1]);
    const num = Number(intel[2]);
    const gen = num >= 10000 ? Math.floor(num / 1000) : num >= 1000 && num < 2000 ? Math.floor(num / 100) : Math.floor(num / 1000);
    return Math.min(100, tier * 9 + Math.min(Math.max(gen, 1), 14) * 3);
  }
  const ryzen = p.match(/ryzen\s*([3579])\s*(\d{4})/);
  if (ryzen) {
    const tier = Number(ryzen[1]);
    const gen = Math.floor(Number(ryzen[2]) / 1000);
    return Math.min(100, tier * 9 + (Math.min(Math.max(gen, 1), 9) + 4) * 3);
  }
  if (/celeron|pentium|athlon|\bn\d{4}\b/.test(p)) return 12;
  if (/core\s*ultra/.test(p)) return 75;
  if (/apple|\bm[1-4]\b/.test(p)) return 70;
  return 0;
}

type UsageNeed = { ram: number; ssd: number; cpu: number };
const usageNeeds: Record<string, UsageNeed> = {
  gaming: { ram: 16, ssd: 512, cpu: 60 },
  "desain/editing": { ram: 16, ssd: 512, cpu: 60 },
  coding: { ram: 16, ssd: 256, cpu: 50 },
  kantor: { ram: 8, ssd: 256, cpu: 40 },
  kuliah: { ram: 8, ssd: 256, cpu: 40 },
  sekolah: { ram: 8, ssd: 256, cpu: 36 },
  "meeting online": { ram: 8, ssd: 256, cpu: 40 },
  "jualan online": { ram: 8, ssd: 256, cpu: 40 }
};
const generalNeed: UsageNeed = { ram: 8, ssd: 256, cpu: 40 };

function needFor(usage?: string[]): UsageNeed {
  const list = (usage ?? []).map((u) => usageNeeds[u]).filter(Boolean);
  if (list.length === 0) return generalNeed;
  return { ram: Math.max(...list.map((n) => n.ram)), ssd: Math.max(...list.map((n) => n.ssd)), cpu: Math.max(...list.map((n) => n.cpu)) };
}

function brandMatches(unit: PickUnit, brand: string): boolean {
  const model = unit.model.toLowerCase();
  const b = brand.toLowerCase();
  if (b === "hp") return /\bhp\b/.test(model);
  if (b === "macbook") return /macbook|apple/.test(model);
  return model.includes(b);
}

function screenNumber(lcd?: string | null): number | null {
  if (!lcd) return null;
  const m = lcd.match(/(\d{2}(?:[.,]\d)?)/);
  return m ? Number(m[1].replace(",", ".")) : null;
}

function ratio(value: number, ideal: number): number {
  if (ideal <= 0) return 1;
  return Math.min(value / ideal, 1.25);
}

/** Kecocokan unit dengan kebutuhan, 0-100+. Hanya memakai data stok, tidak ada tebakan. */
export function fitScore(unit: PickUnit, needs: PickNeeds): { score: number; alasan: string[] } {
  const need = needFor(needs.usage);
  const ram = parseRamGb(unit.ram);
  const ssd = parseSsdGb(unit.ssd);
  const cpu = cpuScore(unit.processor);
  const alasan: string[] = [];

  let score = ratio(ram, need.ram) * 28 + ratio(ssd, need.ssd) * 18 + ratio(cpu || 30, need.cpu) * 34;

  const usageText = (needs.usage ?? []).join(", ");
  if (ram >= need.ram && ram > 0) alasan.push(`RAM ${unit.ram}${usageText ? ` cukup untuk ${usageText}` : ""}`);
  else if (ram > 0) alasan.push(`RAM ${unit.ram} (di bawah ideal untuk ${usageText || "pemakaian ini"})`);
  if (ssd >= need.ssd) alasan.push(`SSD ${unit.ssd} lega`);
  if (cpu >= need.cpu && cpu > 0) alasan.push(`prosesor ${unit.processor} sesuai kebutuhan`);

  if (unit.batteryHealth != null) {
    if (unit.batteryHealth >= 80) {
      score += 5;
      alasan.push(`baterai sehat ${unit.batteryHealth}%`);
    } else if (unit.batteryHealth < 60) score -= 6;
  }
  if (unit.ssdHealth != null && unit.ssdHealth >= 90) score += 3;
  if (unit.isFeatured) score += 3;

  if (needs.touchscreen && unit.isTouchscreen) {
    score += 10;
    alasan.push("touchscreen sesuai permintaan");
  }
  if (needs.screen) {
    const want = Number(needs.screen);
    const have = screenNumber(unit.lcdSize);
    if (have != null && Math.abs(have - want) <= 0.6) {
      score += 8;
      alasan.push(`layar ${have} inci sesuai permintaan`);
    }
  }
  for (const brand of needs.brands ?? []) {
    if (brandMatches(unit, brand)) {
      score += 12;
      alasan.push(`merek ${brand} sesuai preferensi`);
      break;
    }
  }
  if ((needs.usage ?? []).some((u) => u === "kantor" || u === "kuliah") && unit.hasKeyboardBacklight) score += 1;

  return { score: Math.round(score * 10) / 10, alasan };
}

export function wantsFullList(text: string): boolean {
  return /\b(list|daftar)\s*(lengkap|komplit|semua)\b|\bsemua unit\b|\blist komplit\b|\bsemua stok\b/i.test(text);
}

/**
 * Pilih hingga tiga unit. Tanpa budget, pemakaian, merek, atau unit yang ditanyakan => NEEDS_INFO
 * (bot bertanya dulu, tidak menawar unit sembarang).
 */
export function pickUnits(units: PickUnit[], needs: PickNeeds): PickResult {
  const notes: string[] = [];
  const offered = new Set(needs.offeredUnitIds ?? []);
  const hasBudget = needs.budgetMax !== undefined;
  const hasInterest = Boolean(needs.interestUnit);
  const hasNeed = hasBudget || (needs.usage?.length ?? 0) > 0 || (needs.brands?.length ?? 0) > 0 || hasInterest || Boolean(needs.touchscreen);
  if (!hasNeed) return { mode: "NEEDS_INFO", picks: [], notes: ["Kebutuhan dan budget belum diketahui."] };

  let pool = units.filter((u) => u.price > 0);
  if (pool.length === 0) return { mode: "EMPTY", picks: [], notes: ["Tidak ada unit ready."] };

  if (needs.touchscreen) {
    const touch = pool.filter((u) => u.isTouchscreen);
    if (touch.length > 0) pool = touch;
    else notes.push("Tidak ada unit touchscreen di stok saat ini; sampaikan jujur dan tawarkan alternatif non-touchscreen.");
  }
  if ((needs.brands?.length ?? 0) > 0) {
    const branded = pool.filter((u) => (needs.brands ?? []).some((b) => brandMatches(u, b)));
    if (branded.length > 0) pool = branded;
    else notes.push(`Tidak ada unit ${(needs.brands ?? []).join("/")} di stok saat ini; sampaikan jujur dan tawarkan merek lain.`);
  }

  const scored = pool.map((unit) => ({ unit, ...fitScore(unit, needs), offered: offered.has(unit.id) }));
  const fresh = scored.filter((s) => !s.offered);
  const candidates = fresh.length > 0 ? fresh : scored;

  const cap = needs.budgetMax;
  const floor = needs.budgetMin !== undefined ? needs.budgetMin * 0.7 : 0;
  const inBudget = candidates.filter((s) => (cap === undefined || s.unit.price <= cap) && s.unit.price >= floor);

  const picks: Pick[] = [];
  const used = new Set<string>();
  const add = (s: (typeof scored)[number], role: PickRole) => {
    if (used.has(s.unit.id)) return;
    used.add(s.unit.id);
    picks.push({ role, unit: s.unit, fit: s.score, alasan: s.alasan, sudahDitawarkan: s.offered });
  };
  const best = (list: typeof scored) => list.slice().sort((a, b) => b.score - a.score || a.unit.price - b.unit.price)[0];

  // Unit yang ditanyakan pelanggan dari tautan katalog selalu jadi fokus.
  let anchor: (typeof scored)[number] | undefined;
  if (hasInterest) {
    anchor = scored.find((s) => s.unit.nomorUnit.toLowerCase() === needs.interestUnit!.toLowerCase());
    if (anchor) add(anchor, "PILIHAN_PELANGGAN");
  }

  let pas = anchor;
  if (!pas) {
    if (inBudget.length > 0) {
      pas = best(inBudget);
      add(pas, "PAS");
    } else if (cap !== undefined) {
      notes.push("Tidak ada unit di dalam budget pelanggan.");
    } else {
      // tanpa budget: nilai-per-rupiah supaya tidak selalu memilih yang termahal
      pas = candidates.slice().sort((a, b) => b.score - b.unit.price / 250_000 - (a.score - a.unit.price / 250_000))[0];
      if (pas) add(pas, "PAS");
    }
  }

  const refPrice = pas?.unit.price ?? cap ?? 0;
  const refFit = pas?.score ?? 0;

  if (pas || cap !== undefined) {
    const cheaperPool = candidates.filter(
      (s) => !used.has(s.unit.id) && refPrice > 0 && s.unit.price <= refPrice * 0.92 && s.score >= refFit * 0.6 && s.unit.price >= floor * 0.6
    );
    const hemat = best(cheaperPool.filter((s) => cap === undefined || s.unit.price <= cap));
    if (hemat) add(hemat, "HEMAT");

    // "Naik sedikit": lebih mahal dari pilihan utama (atau di atas budget bila belum ada pilihan utama),
    // paling tinggi sekitar 20-30 persen di atasnya, dan kecocokannya tidak lebih buruk.
    const upFloor = pas ? pas.unit.price * 1.05 : (cap ?? 0);
    const upLimit = cap !== undefined ? Math.max(cap * 1.2, refPrice * 1.1) : refPrice * 1.3;
    const upPool = candidates.filter(
      (s) => !used.has(s.unit.id) && s.unit.price > upFloor && s.unit.price <= upLimit && s.score >= refFit - 3
    );
    const naik = best(upPool);
    if (naik) {
      add(naik, "NAIK_SEDIKIT");
      if (cap !== undefined && naik.unit.price > cap) notes.push("Pilihan NAIK_SEDIKIT sedikit di atas budget; sebut itu terus terang.");
    }
  }

  if (picks.length === 0) return { mode: "EMPTY", picks: [], notes: notes.length ? notes : ["Tidak ada unit yang cocok."] };
  const order: PickRole[] = ["PILIHAN_PELANGGAN", "PAS", "HEMAT", "NAIK_SEDIKIT"];
  picks.sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role));
  return { mode: "PICKED", picks: picks.slice(0, 3), notes };
}
