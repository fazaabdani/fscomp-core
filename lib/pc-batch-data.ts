import type { PaymentStatus } from "@prisma/client";
import { inventoryStatusLabel } from "./inventory";
import { prisma } from "./prisma";

export const pcPaymentLabel: Record<PaymentStatus, string> = {
  BELUM_JATUH_TEMPO: "Belum jatuh tempo",
  MENDEKATI_TEMPO: "Mendekati tempo",
  BUTUH_FOLLOW_UP: "Butuh follow up",
  LUNAS: "Lunas"
};

export const pcPaymentFromLabel: Record<string, PaymentStatus> = {
  "Belum jatuh tempo": "BELUM_JATUH_TEMPO",
  "Mendekati tempo": "MENDEKATI_TEMPO",
  "Butuh follow up": "BUTUH_FOLLOW_UP",
  Lunas: "LUNAS"
};

export const pcPaymentTone: Record<string, string> = {
  Lunas: "green",
  "Belum jatuh tempo": "yellow",
  "Mendekati tempo": "yellow",
  "Butuh follow up": "red"
};

const KIND_LABEL: Record<string, string> = {
  PC_SET: "PC set", PC_ONLY: "PC only", AIO: "All-in-one", MONITOR: "Monitor", ACCESSORY: "Aksesoris", AKSESORIS: "Aksesoris", COMPONENT: "Komponen"
};

const DAY_MS = 86_400_000;

export type PcBatchItem = {
  id: string;
  name: string;
  kindLabel: string;
  spec: string;
  condition: string;
  costPrice: number;
  salePrice: number | null;
  statusCode: string;
  status: string;
  /** Lama barang di stok (hari) sejak tanggal masuk batch; hanya untuk yang masih berstatus Stok. */
  ageDays: number | null;
};

export type PcBatchView = {
  id: string;
  nomorBatch: string;
  supplier: string;
  tanggalMasuk: string;
  tanggalTempo: string;
  statusPembayaran: string;
  catatan: string;
  items: PcBatchItem[];
  totalModal: number;
  stockCount: number;
  soldCount: number;
  stockModal: number;
  /** Selisih harga jual dan modal untuk barang yang sudah terjual. */
  soldProfit: number;
  oldestStockDays: number | null;
  /** Selisih hari ke tempo: negatif = sudah lewat. */
  dueDays: number;
};

function toView(batch: {
  id: string;
  nomorBatch: string;
  supplier: string;
  tanggalMasuk: Date;
  tanggalTempo: Date;
  statusPembayaran: PaymentStatus;
  catatan: string | null;
  items: { id: string; name: string; category: string; catalogKind: string | null; specification: string | null; brandModel: string | null; condition: string; costPrice: number; salePrice: number | null; status: Parameters<typeof inventoryStatusLabel>[0] }[];
}): PcBatchView {
  const now = Date.now();
  const masuk = batch.tanggalMasuk.getTime();
  const items: PcBatchItem[] = batch.items.map((item) => ({
    id: item.id,
    name: item.name,
    kindLabel: KIND_LABEL[item.catalogKind ?? item.category] ?? item.catalogKind ?? item.category,
    spec: item.specification ?? item.brandModel ?? "",
    condition: item.condition === "NEW" ? "Baru" : "Second",
    costPrice: item.costPrice,
    salePrice: item.salePrice,
    statusCode: item.status,
    status: inventoryStatusLabel(item.status),
    ageDays: item.status === "STOCK" ? Math.max(0, Math.floor((now - masuk) / DAY_MS)) : null
  }));
  const stock = items.filter((item) => item.statusCode === "STOCK");
  const sold = batch.items.filter((item) => item.status === "SOLD");
  return {
    id: batch.id,
    nomorBatch: batch.nomorBatch,
    supplier: batch.supplier,
    tanggalMasuk: batch.tanggalMasuk.toISOString().slice(0, 10),
    tanggalTempo: batch.tanggalTempo.toISOString().slice(0, 10),
    statusPembayaran: pcPaymentLabel[batch.statusPembayaran],
    catatan: batch.catatan ?? "",
    items,
    totalModal: items.reduce((sum, item) => sum + item.costPrice, 0),
    stockCount: stock.length,
    soldCount: sold.length,
    stockModal: stock.reduce((sum, item) => sum + item.costPrice, 0),
    soldProfit: sold.reduce((sum, item) => sum + ((item.salePrice ?? 0) > 0 ? (item.salePrice ?? 0) - item.costPrice : 0), 0),
    oldestStockDays: stock.length > 0 ? Math.max(...stock.map((item) => item.ageDays ?? 0)) : null,
    dueDays: Math.round((Date.parse(batch.tanggalTempo.toISOString().slice(0, 10)) - Date.parse(todayJakarta())) / DAY_MS)
  };
}

const itemSelect = {
  id: true, name: true, category: true, catalogKind: true, specification: true, brandModel: true, condition: true, costPrice: true, salePrice: true, status: true
} as const;

export async function getPcBatches(): Promise<{ connected: boolean; batches: PcBatchView[] }> {
  try {
    const rows = await prisma.pcBatch.findMany({
      include: { items: { select: itemSelect, orderBy: { createdAt: "asc" } } },
      orderBy: { tanggalMasuk: "desc" }
    });
    return { connected: true, batches: rows.map(toView) };
  } catch {
    return { connected: false, batches: [] };
  }
}

export async function getPcBatchForEdit(id: string) {
  try {
    const batch = await prisma.pcBatch.findUnique({ where: { id }, include: { _count: { select: { items: true } } } });
    if (!batch) return null;
    return {
      id: batch.id,
      nomorBatch: batch.nomorBatch,
      supplier: batch.supplier,
      tanggalMasuk: batch.tanggalMasuk.toISOString().slice(0, 10),
      tanggalTempo: batch.tanggalTempo.toISOString().slice(0, 10),
      statusPembayaran: pcPaymentLabel[batch.statusPembayaran],
      catatan: batch.catatan ?? "",
      itemCount: batch._count.items
    };
  } catch {
    return null;
  }
}

/** Pilihan batch PC untuk formulir Inventori (terbaru dulu). */
export async function getPcBatchOptions() {
  try {
    const rows = await prisma.pcBatch.findMany({
      select: { id: true, nomorBatch: true, supplier: true, tanggalMasuk: true },
      orderBy: { tanggalMasuk: "desc" },
      take: 80
    });
    return rows.map((row) => ({ id: row.id, nomorBatch: row.nomorBatch, supplier: row.supplier, tanggalMasuk: row.tanggalMasuk.toISOString().slice(0, 10) }));
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Pengingat tempo dan rekap pembayaran Batch PC
// ---------------------------------------------------------------------------------------------

/** Barang yang rusak, hilang, atau diretur tidak ikut dibayar ke supplier (sama seperti aturan barang non-laptop di batch laptop). */
const HELD_STATUSES = new Set(["DAMAGED", "LOST", "RETURNED"]);

/** Tanggal hari ini menurut WIB (yyyy-mm-dd), supaya "lewat tempo" tidak bergeser oleh zona waktu server. */
function todayJakarta() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export const PC_DUE_SOON_DAYS = 7;

export type PcDueLevel = "overdue" | "today" | "soon";

export type PcBatchDue = {
  id: string;
  nomorBatch: string;
  supplier: string;
  tanggalTempo: string;
  /** Selisih hari ke tempo: negatif = sudah lewat. */
  days: number;
  level: PcDueLevel;
  statusPembayaran: string;
  itemCount: number;
  /** Modal barang yang ikut dibayar (tanpa yang rusak/hilang/retur). */
  payableModal: number;
};

export function pcDueText(days: number) {
  if (days < 0) return `Lewat tempo ${Math.abs(days)} hari`;
  if (days === 0) return "Jatuh tempo hari ini";
  return `Tempo ${days} hari lagi`;
}

/**
 * Batch PC yang belum lunas dan sudah lewat tempo atau tempo dalam PC_DUE_SOON_DAYS hari.
 * Dihitung dari tanggal tempo, bukan dari status manual, jadi tidak bergantung pada ingat mengubah status.
 */
export async function getPcBatchDueReminders(): Promise<{ count: number; overdueCount: number; items: PcBatchDue[] }> {
  try {
    const today = Date.parse(todayJakarta());
    const rows = await prisma.pcBatch.findMany({
      where: { statusPembayaran: { not: "LUNAS" } },
      include: { items: { select: { costPrice: true, status: true } } },
      orderBy: { tanggalTempo: "asc" }
    });
    const items: PcBatchDue[] = rows
      .map((row) => {
        const due = Date.parse(row.tanggalTempo.toISOString().slice(0, 10));
        const days = Math.round((due - today) / DAY_MS);
        const payable = row.items.filter((item) => !HELD_STATUSES.has(item.status));
        return {
          id: row.id,
          nomorBatch: row.nomorBatch,
          supplier: row.supplier,
          tanggalTempo: row.tanggalTempo.toISOString().slice(0, 10),
          days,
          level: (days < 0 ? "overdue" : days === 0 ? "today" : "soon") as PcDueLevel,
          statusPembayaran: pcPaymentLabel[row.statusPembayaran],
          itemCount: row.items.length,
          payableModal: payable.reduce((sum, item) => sum + item.costPrice, 0)
        };
      })
      .filter((item) => item.days <= PC_DUE_SOON_DAYS);
    return { count: items.length, overdueCount: items.filter((item) => item.level === "overdue").length, items };
  } catch {
    return { count: 0, overdueCount: 0, items: [] };
  }
}

export async function getPcBatchPaymentSummary(batchId: string) {
  try {
    const batch = await prisma.pcBatch.findUnique({
      where: { id: batchId },
      include: { items: { orderBy: { createdAt: "asc" } } }
    });
    if (!batch) return null;

    const toRow = (item: (typeof batch.items)[number]) => ({
      id: item.id,
      name: item.name,
      kindLabel: KIND_LABEL[item.catalogKind ?? item.category] ?? item.catalogKind ?? item.category,
      spec: item.specification ?? item.brandModel ?? "",
      condition: item.condition === "NEW" ? "Baru" : "Second",
      costPrice: item.costPrice,
      status: inventoryStatusLabel(item.status),
      note: (item.notes ?? "").replace(/\s+/g, " ").trim()
    });
    const payable = batch.items.filter((item) => !HELD_STATUSES.has(item.status));
    const held = batch.items.filter((item) => HELD_STATUSES.has(item.status));
    const totalModal = batch.items.reduce((sum, item) => sum + item.costPrice, 0);
    const netTransfer = payable.reduce((sum, item) => sum + item.costPrice, 0);
    const days = Math.round((Date.parse(batch.tanggalTempo.toISOString().slice(0, 10)) - Date.parse(todayJakarta())) / DAY_MS);

    return {
      id: batch.id,
      nomorBatch: batch.nomorBatch,
      supplier: batch.supplier,
      tanggalMasuk: batch.tanggalMasuk.toISOString().slice(0, 10),
      tanggalTempo: batch.tanggalTempo.toISOString().slice(0, 10),
      statusPembayaran: pcPaymentLabel[batch.statusPembayaran],
      isPaid: batch.statusPembayaran === "LUNAS",
      dueDays: days,
      catatan: batch.catatan ?? "",
      totalModal,
      netTransfer,
      totalHeld: totalModal - netTransfer,
      stockCount: batch.items.filter((item) => item.status === "STOCK").length,
      soldCount: batch.items.filter((item) => item.status === "SOLD").length,
      payableItems: payable.map(toRow),
      heldItems: held.map(toRow)
    };
  } catch {
    return null;
  }
}
