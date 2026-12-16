"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { dateInput, entityId, formValues, requiredText, z } from "@/lib/form-validation";
import { pcPaymentFromLabel } from "@/lib/pc-batch-data";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/session";

const pcBatchSchema = z.object({
  supplier: requiredText(160),
  tanggalMasuk: dateInput,
  // Boleh kosong hanya untuk batch titip jual (tidak punya tempo tanggal).
  tanggalTempo: dateInput.or(z.literal(""))
});

function text(formData: FormData, key: string) {
  return String(formData.get(key) ?? "").trim();
}

function rupiah(formData: FormData, key: string) {
  const value = Math.round(Number(text(formData, key).replace(/[^0-9]/g, "")));
  return Number.isFinite(value) ? Math.min(Math.max(value, 0), 1_000_000_000) : 0;
}

/** Nomor batch kosong diisi otomatis dengan pola SUPPLIER-TAHUN-BULAN-TANGGAL (sama seperti batch laptop), ditambah huruf bila sudah dipakai. */
async function resolveNomorBatch(raw: string, supplier: string, tanggalMasuk: string, ignoreId?: string) {
  const base = raw
    || `${supplier.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "PC"}-${tanggalMasuk}`;
  for (let index = 0; index < 26; index += 1) {
    const candidate = index === 0 ? base : `${base}-${String.fromCharCode(64 + index)}`;
    const existing = await prisma.pcBatch.findUnique({ where: { nomorBatch: candidate }, select: { id: true } });
    if (!existing || existing.id === ignoreId) return candidate;
    if (raw) return null; // nomor yang diketik sendiri tidak boleh diganti diam-diam
  }
  return null;
}

export async function createPcBatchAction(formData: FormData) {
  await requireRole(["admin", "teknisi"]);
  if (!pcBatchSchema.safeParse(formValues(formData)).success) redirect("/batch-pc/new?error=invalid-input");

  const supplier = text(formData, "supplier");
  const tanggalMasuk = text(formData, "tanggalMasuk");
  const titipJual = formData.get("titipJual") === "on";
  // Titip jual tidak punya tempo tanggal: diisi sama dengan tanggal masuk sebagai penanda.
  const tanggalTempo = text(formData, "tanggalTempo") || (titipJual ? tanggalMasuk : "");
  if (!tanggalTempo) redirect("/batch-pc/new?error=tempo-wajib");
  if (tanggalTempo < tanggalMasuk) redirect("/batch-pc/new?error=tempo-sebelum-masuk");

  const nomorBatch = await resolveNomorBatch(text(formData, "nomorBatch"), supplier, tanggalMasuk);
  if (!nomorBatch) redirect("/batch-pc/new?error=duplicate");

  await prisma.pcBatch.create({
    data: {
      nomorBatch,
      supplier,
      tanggalMasuk: new Date(tanggalMasuk),
      tanggalTempo: new Date(tanggalTempo),
      statusPembayaran: pcPaymentFromLabel[text(formData, "statusPembayaran")] ?? "BELUM_JATUH_TEMPO",
      titipJual,
      catatan: text(formData, "catatan") || null
    }
  });

  revalidatePath("/batch-pc");
  redirect("/batch-pc?saved=created");
}

export async function updatePcBatchAction(batchId: string, formData: FormData) {
  await requireRole(["admin", "teknisi"]);
  if (!entityId.safeParse(batchId).success || !pcBatchSchema.safeParse(formValues(formData)).success) {
    redirect(`/batch-pc/${batchId}/edit?error=invalid-input`);
  }

  const supplier = text(formData, "supplier");
  const tanggalMasuk = text(formData, "tanggalMasuk");
  const titipJual = formData.get("titipJual") === "on";
  const tanggalTempo = text(formData, "tanggalTempo") || (titipJual ? tanggalMasuk : "");
  if (!tanggalTempo) redirect(`/batch-pc/${batchId}/edit?error=tempo-wajib`);
  if (tanggalTempo < tanggalMasuk) redirect(`/batch-pc/${batchId}/edit?error=tempo-sebelum-masuk`);

  const nomorBatch = await resolveNomorBatch(text(formData, "nomorBatch"), supplier, tanggalMasuk, batchId);
  if (!nomorBatch) redirect(`/batch-pc/${batchId}/edit?error=duplicate`);

  try {
    await prisma.pcBatch.update({
      where: { id: batchId },
      data: {
        nomorBatch,
        supplier,
        tanggalMasuk: new Date(tanggalMasuk),
        tanggalTempo: new Date(tanggalTempo),
        statusPembayaran: pcPaymentFromLabel[text(formData, "statusPembayaran")] ?? "BELUM_JATUH_TEMPO",
        titipJual,
        sudahDibayar: rupiah(formData, "sudahDibayar"),
        catatan: text(formData, "catatan") || null
      }
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") redirect("/batch-pc?error=not-found");
    throw error;
  }

  revalidatePath("/batch-pc");
  redirect("/batch-pc?saved=updated");
}

export async function deletePcBatchAction(batchId: string, formData: FormData) {
  const currentUser = await requireRole(["admin"]);
  if (!entityId.safeParse(batchId).success) redirect("/batch-pc?error=invalid-input");
  if (text(formData, "confirmUsername") !== currentUser.username) redirect("/batch-pc?error=confirm");

  const batch = await prisma.pcBatch.findUnique({ where: { id: batchId }, select: { id: true, _count: { select: { items: true } } } });
  if (!batch) redirect("/batch-pc?error=not-found");
  // Barang tidak ikut terhapus: batch hanya boleh dihapus bila sudah kosong (pindahkan barangnya lebih dulu dari Inventori).
  if (batch._count.items > 0) redirect("/batch-pc?error=has-items");

  await prisma.pcBatch.delete({ where: { id: batchId } });
  revalidatePath("/batch-pc");
  redirect("/batch-pc?saved=deleted");
}
