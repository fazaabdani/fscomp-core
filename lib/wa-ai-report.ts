/**
 * Logika murni untuk ringkasan mingguan bot WhatsApp: pembagian budget dan perbandingan permintaan
 * dengan stok. Tanpa akses database supaya bisa dites.
 */

export type BudgetBucket = { id: string; label: string; min: number; max: number };

export const budgetBuckets: BudgetBucket[] = [
  { id: "b1", label: "di bawah Rp2 jt", min: 0, max: 2_000_000 },
  { id: "b2", label: "Rp2-3 jt", min: 2_000_000, max: 3_000_000 },
  { id: "b3", label: "Rp3-4 jt", min: 3_000_000, max: 4_000_000 },
  { id: "b4", label: "Rp4-5 jt", min: 4_000_000, max: 5_000_000 },
  { id: "b5", label: "Rp5-7 jt", min: 5_000_000, max: 7_000_000 },
  { id: "b6", label: "di atas Rp7 jt", min: 7_000_000, max: Number.POSITIVE_INFINITY }
];

/** Batas atas budget (budgetMax) dimasukkan ke pita yang min <= nilai < max. */
export function bucketOf(value: number): BudgetBucket | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  return budgetBuckets.find((bucket) => value >= bucket.min && value < bucket.max) ?? null;
}

export type BudgetGapRow = { bucket: BudgetBucket; demand: number; stock: number; gap: boolean };

/**
 * Bandingkan jumlah pelanggan yang menyebut budget di pita tertentu dengan jumlah unit tersedia di
 * pita harga yang sama. gap=true bila ada peminat tetapi stok kurang dari separuh peminat
 * (sinyal untuk kulak) atau stok nol.
 */
export function budgetGap(budgets: number[], unitPrices: number[]): BudgetGapRow[] {
  const demand = new Map<string, number>();
  for (const value of budgets) {
    const bucket = bucketOf(value);
    if (bucket) demand.set(bucket.id, (demand.get(bucket.id) ?? 0) + 1);
  }
  const stock = new Map<string, number>();
  for (const price of unitPrices) {
    const bucket = bucketOf(price);
    if (bucket) stock.set(bucket.id, (stock.get(bucket.id) ?? 0) + 1);
  }
  return budgetBuckets.map((bucket) => {
    const d = demand.get(bucket.id) ?? 0;
    const s = stock.get(bucket.id) ?? 0;
    return { bucket, demand: d, stock: s, gap: d > 0 && (s === 0 || s * 2 < d) };
  });
}

/** Nomor ke bentuk 62xxxxxxxx supaya nomor chat dan nomor nota bisa dicocokkan. */
export function canonicalPhone(value: string | null | undefined): string {
  const digits = (value ?? "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("62")) return digits;
  if (digits.startsWith("0")) return `62${digits.slice(1)}`;
  if (digits.startsWith("8")) return `62${digits}`;
  return digits;
}

export type SourceRow = { source: string; chats: number; bought: number; rate: number };

export function conversionBySource(
  customers: Array<{ phone: string; source: string | null; firstChatAt: Date }>,
  sales: Array<{ phone: string; soldAt: Date }>
): SourceRow[] {
  const byPhone = new Map<string, Date[]>();
  for (const sale of sales) {
    const key = canonicalPhone(sale.phone);
    if (!key) continue;
    const list = byPhone.get(key) ?? [];
    list.push(sale.soldAt);
    byPhone.set(key, list);
  }
  const rows = new Map<string, { chats: number; bought: number }>();
  for (const customer of customers) {
    const source = customer.source ?? "BELUM_DIKETAHUI";
    const row = rows.get(source) ?? { chats: 0, bought: 0 };
    row.chats += 1;
    const sold = byPhone.get(canonicalPhone(customer.phone)) ?? [];
    if (sold.some((date) => date.getTime() >= customer.firstChatAt.getTime())) row.bought += 1;
    rows.set(source, row);
  }
  return Array.from(rows.entries())
    .map(([source, row]) => ({ source, chats: row.chats, bought: row.bought, rate: row.chats ? row.bought / row.chats : 0 }))
    .sort((a, b) => b.chats - a.chats);
}
