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
    oldestStockDays: stock.length > 0 ? Math.max(...stock.map((item) => item.ageDays ?? 0)) : null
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
