"use server";

import { Prisma, type LicenseDurationType, type LicenseType, type SaleLocation } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/session";
import { entityId, formValues, nonNegativeInteger, optionalText, requiredText, z } from "@/lib/form-validation";
import { inferLicenseType, inferLicenseVersion, licenseDisplayName } from "@/lib/licenses";
import { saleProfitSplit } from "@/lib/profit-split";
import { hasBundledBagAndMouse, itemTotals, sameItems } from "@/lib/sale-items";
import { PACKAGE_CATEGORY, buildPackageLines, cleanLineText, componentsMissingCost, warrantyLabel } from "@/lib/pc-package";
import { PAYMENT_METHODS, clampMarketplaceFee, itemsMissingCost, marketplaceNameValue, paymentStatus } from "@/lib/sale-payments";

function text(formData: FormData, key: string) {
  return String(formData.get(key) ?? "").trim();
}

function numberValue(formData: FormData, key: string) {
  const value = Number(formData.get(key));
  return Number.isFinite(value) ? value : 0;
}

function numberArray(formData: FormData, key: string) {
  return formData.getAll(key).map((value) => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return 0;
    return Math.min(Math.max(parsed, 0), 1_000_000_000);
  });
}

function textArray(formData: FormData, key: string) {
  return formData.getAll(key).map((value) => String(value ?? "").trim());
}

function warrantyText(formData: FormData, key: string, fallbackAmount: number, fallbackUnit: "minggu" | "bulan", allowEmpty = false) {
  if (allowEmpty && !(numberValue(formData, `${key}Amount`) > 0)) return "Tidak ada";
  const amount = Math.max(1, numberValue(formData, `${key}Amount`) || fallbackAmount);
  const unitInput = text(formData, `${key}Unit`).toLowerCase();
  const unit = unitInput === "minggu" || unitInput === "bulan" ? unitInput : fallbackUnit;
  return `${amount} ${unit}`;
}

function licenseTypeValue(value: string): LicenseType | null {
  if (value === "WINDOWS" || value === "ANTIVIRUS" || value === "OTHER") return value;
  if (value === "OFFICE") return "OFFICE";
  return null;
}

function licenseDurationValue(value: string): LicenseDurationType {
  if (value === "YEARLY" || value === "CUSTOM") return value;
  return "LIFETIME";
}

function dateValue(rawDate: string) {
  if (!rawDate) return null;
  const date = new Date(`${rawDate}T00:00:00+07:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function processorGeneration(processor: string) {
  const normalized = processor.toLowerCase();
  const genMatch = normalized.match(/gen\s*(\d+)/);
  if (genMatch) return Number(genMatch[1]);
  const intelCodeMatch = normalized.match(/\b[ui][3579][- ]?(\d{4,5})/);
  if (intelCodeMatch) {
    const code = intelCodeMatch[1];
    return code.length === 5 ? Number(code.slice(0, 2)) : Number(code.slice(0, 1));
  }
  return 0;
}

function hasWindows11Daily(qcHarian: { windowsVersion?: string | null }[]) {
  const latestDaily = qcHarian[0];
  return Boolean(latestDaily?.windowsVersion?.toLowerCase().includes("windows 11"));
}

function invoiceNumber() {
  const now = new Date();
  const date = now.toISOString().slice(0, 10).replaceAll("-", "");
  const time = `${now.getHours()}${now.getMinutes()}${now.getSeconds()}`.padStart(6, "0");
  const suffix = Math.random().toString(36).slice(2, 5).toUpperCase();
  return `FS-${date}-${time}-${suffix}`;
}

function buildCustomerThanksMessage(receiptUrl: string, location: SaleLocation, includesLaptop: boolean) {
  const storeName = location === "KAJEN" ? "FSID" : "FS Comp";
  if (!includesLaptop) {
    return [
      "Assalamu'alaikum kak.",
      "",
      `Terima kasih sudah membeli lisensi/software di ${storeName}.`,
      "Lisensi dan bukti transaksi sudah kami catat agar layanan purna jual lebih mudah.",
      "",
      `Nota digital: ${receiptUrl}`,
      "",
      "Simpan product key dan akun aktivasi dengan aman. Jika ada kendala aktivasi, silakan langsung hubungi kami.",
      `Terima kasih sudah percaya berbelanja di ${storeName}.`
    ].join("\n");
  }
  return [
    "Assalamu'alaikum kak.",
    "",
    `Terima kasih sudah membeli laptop di ${storeName}.`,
    "Semoga laptopnya bermanfaat, awet, dan bisa membantu kebutuhan kerja, sekolah, kuliah, usaha, maupun aktivitas sehari-hari.",
    "",
    `Nota digital: ${receiptUrl}`,
    "",
    "Supaya laptop second-nya lebih awet, berikut beberapa tips perawatan dari kami:",
    "",
    "1. Wajib rutin dipakai / dinyalakan minimal 3 kali seminggu selama 15-30 menit.",
    "2. Simpan di tempat kering, hindari tempat lembap atau rawan terkena air.",
    "3. Gunakan charger yang sesuai.",
    "4. Jangan dipakai di atas kasur, lebih aman di meja atau alas keras.",
    "5. Jaga agar tidak overheat, beri jeda jika terasa panas.",
    "6. Matikan laptop dengan benar lewat shutdown Windows.",
    "7. Jangan biarkan baterai sering habis total, charger saat sekitar 20-30%.",
    "8. Jauhkan dari cairan seperti air, kopi, teh, dan hujan.",
    "9. Jangan install aplikasi sembarangan agar aman dari virus atau Windows error.",
    "10. Segera konsultasi kalau ada gejala aneh seperti panas, keyboard error, layar kedip, baterai boros, atau sering restart.",
    "",
    "Kalau ada kendala atau ingin konsultasi, silakan langsung hubungi kami nggih.",
    `Terima kasih sudah percaya belanja di ${storeName}.`
  ].join("\n");
}

async function notifySaleToN8n(payload: {
  saleId: string;
  invoiceNumber: string;
  unit: string;
  location: SaleLocation;
  subtotal: number;
  grossProfit: number;
  paymentMethod: string;
  buyerName: string;
  buyerPhone: string;
  buyerAddress: string;
}) {
  const webhookUrl = process.env.N8N_SALES_WEBHOOK_URL;
  const publicUrl = process.env.CORE_PUBLIC_URL ?? "https://core.fscomp.id";
  if (!webhookUrl) return;
  const split = saleProfitSplit(payload.location, payload.grossProfit);

  try {
    await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...payload,
        notifyTo: process.env.WA_OWNER_NUMBER ?? "0816660056",
        notifyGroup: process.env.WA_REPORT_GROUP_ID ?? "",
        sourceLocation: payload.location === "WIRADESA" ? "Wiradesa utama" : "Kajen secondary",
        wiradesaProfitShare: split.wiradesaShare,
        kajenProfitShare: split.kajenShare,
        receiptUrl: `${publicUrl}/sales/${payload.saleId}/receipt`,
        customerReceiptUrl: `${publicUrl}/nota/${payload.saleId}`,
        message: [
          "*FS Comp Core - Penjualan Baru*",
          `Invoice: ${payload.invoiceNumber}`,
          `Unit: ${payload.unit}`,
          `Lokasi: ${payload.location === "WIRADESA" ? "Wiradesa" : "Kajen"}`,
          `Total: Rp ${payload.subtotal.toLocaleString("id-ID")}`,
          `Profit kotor: Rp ${payload.grossProfit.toLocaleString("id-ID")}`,
          payload.location === "KAJEN" ? `Bagi hasil: Kajen Rp ${split.kajenShare.toLocaleString("id-ID")} / Wiradesa Rp ${split.wiradesaShare.toLocaleString("id-ID")}` : "",
          `Pembayaran: ${payload.paymentMethod}`,
          `Pembeli: ${payload.buyerName || "-"}`,
          `WA pembeli: ${payload.buyerPhone || "-"}`,
          `Alamat: ${payload.buyerAddress || "-"}`
        ].filter(Boolean).join("\n"),
        customerPhone: payload.buyerPhone,
        customerMessage: buildCustomerThanksMessage(`${publicUrl}/nota/${payload.saleId}`, payload.location, !payload.unit.includes("tanpa laptop"))
      })
    });
  } catch {
    // Notifikasi n8n tidak boleh menggagalkan transaksi kasir.
  }
}

const LEAD_SOURCES = ["KATALOG", "WHATSAPP", "INSTAGRAM", "TIKTOK_FB", "IKLAN_META", "TOKO", "MARKETPLACE", "REFERRAL", "LAINNYA"];
function leadSourceValue(value: string) {
  return LEAD_SOURCES.includes(value) ? value : null;
}

// Serial number & garansi per baris: isian kasir, atau otomatis dari data inventaris yang ditautkan.
async function readItemRows(formData: FormData) {
  const itemNames = textArray(formData, "itemName");
  const itemCategories = textArray(formData, "itemCategory");
  const itemQty = numberArray(formData, "itemQty");
  const itemPrices = numberArray(formData, "itemPrice");
  const itemCosts = numberArray(formData, "itemCost");
  const itemInventoryIds = textArray(formData, "itemInventoryId");
  const itemSerials = textArray(formData, "itemSerial");
  const itemWarranties = textArray(formData, "itemWarranty");
  const linkedIds = itemInventoryIds.filter(Boolean);
  const inventoryInfo = new Map<string, { serialNumber: string | null; warrantyDuration: number; warrantyDurationUnit: string }>();
  if (linkedIds.length > 0) {
    const rows = await prisma.inventoryItem.findMany({
      where: { id: { in: linkedIds } },
      select: { id: true, serialNumber: true, warrantyDuration: true, warrantyDurationUnit: true }
    });
    for (const row of rows) inventoryInfo.set(row.id, row);
  }
  return itemNames.map((name, index) => {
    const inventoryItemId = itemInventoryIds[index] || null;
    const linked = inventoryItemId ? inventoryInfo.get(inventoryItemId) : undefined;
    return {
      name,
      category: itemCategories[index] || "BONUS",
      qty: inventoryItemId ? 1 : Math.max(0, itemQty[index] || 0),
      unitPrice: Math.max(0, itemPrices[index] || 0),
      unitCost: Math.max(0, itemCosts[index] || 0),
      inventoryItemId,
      serialNumber: cleanLineText(itemSerials[index] || linked?.serialNumber || "", 80),
      warrantyNote: cleanLineText(itemWarranties[index] || (linked ? warrantyLabel(linked.warrantyDuration, linked.warrantyDurationUnit) : ""), 60)
    };
  });
}

export async function createSaleAction(formData: FormData) {
  const currentUser = await requireRole(["admin", "teknisi", "sales"]);
  const standalone = text(formData, "saleMode") === "STANDALONE";
  const errorPath = standalone ? "/sales/non-laptop" : "/sales";

  const validation = z.object({
    unitId: entityId.optional().or(z.literal("")),
    soldPrice: nonNegativeInteger,
    dpAmount: nonNegativeInteger.optional().or(z.literal("")),
    paymentMethod: requiredText(40),
    buyerName: optionalText(120),
    buyerPhone: optionalText(30),
    buyerAddress: optionalText(500),
    notes: optionalText(1000)
  }).safeParse(formValues(formData));
  if (!validation.success) redirect(`${errorPath}?error=invalid-input`);
  // Asal pembeli wajib (dipilih lewat popup di kasir) supaya pelacakan klik katalog -> terjual tidak bolong.
  if (!leadSourceValue(text(formData, "leadSource"))) redirect(`${errorPath}?error=asal-pembeli`);

  const unitId = text(formData, "unitId");
  const soldPrice = numberValue(formData, "soldPrice");
  const dpAmountInput = numberValue(formData, "dpAmount");
  const paymentMethod = text(formData, "paymentMethod") || "Cash";
  const buyerName = text(formData, "buyerName");
  const buyerPhone = text(formData, "buyerPhone");
  const buyerAddress = text(formData, "buyerAddress");
  const notes = text(formData, "notes");
  // Mode paket (PC rakitan): satu harga paket, komponen per baris dengan S/N & garansi masing-masing.
  const packageMode = standalone && text(formData, "packageMode") === "on";
  const warrantySoftware = standalone ? "Tidak ada" : warrantyText(formData, "warrantySoftware", 3, "bulan");
  const warrantyHardware = packageMode
    ? "Per komponen"
    : standalone ? warrantyText(formData, "warrantyHardware", 3, "bulan", true) : warrantyText(formData, "warrantyHardware", 3, "minggu");
  const packageName = cleanLineText(text(formData, "packageName"), 120);
  const packagePrice = numberValue(formData, "packagePrice");
  const selectedLicenseType = licenseTypeValue(text(formData, "licenseType"));
  const licenseVersionInput = text(formData, "licenseVersion");
  const licenseDurationType = licenseDurationValue(text(formData, "licenseDurationType"));
  const licenseValidUntil = dateValue(text(formData, "licenseValidUntil"));
  const licenseProductKey = text(formData, "licenseProductKey");

  if ((!standalone && !unitId) || (!standalone && soldPrice <= 0)) {
    redirect(`${errorPath}?error=data-kurang`);
  }

  const unit = !standalone && unitId ? await prisma.unit.findUnique({
    where: { id: unitId },
    include: {
      qcHarian: {
        orderBy: { tanggal: "desc" },
        take: 1,
        select: { masihLolos: true, windowsVersion: true, tanggal: true }
      }
    }
  }) : null;
  if (!standalone && !unit) {
    redirect(`${errorPath}?error=unit-tidak-ditemukan`);
  }

  if (unit) {
    const existingActiveSale = await prisma.sale.findFirst({
      where: { unitId: unit.id, voidedAt: null },
      select: { id: true }
    });
    if (existingActiveSale) {
      redirect(`/sales/${existingActiveSale.id}/receipt?duplicate=1`);
    }
  }
  const requestedLocation = text(formData, "location");
  const location: SaleLocation = requestedLocation === "KAJEN" ? "KAJEN" : "WIRADESA";

  const latestDailyQc = unit?.qcHarian[0];
  if (!standalone && !latestDailyQc) {
    redirect(`${errorPath}?error=qc-harian-belum-diisi`);
  }

  if (latestDailyQc && latestDailyQc.masihLolos === "TIDAK_LOLOS") {
    redirect(`${errorPath}?error=qc-harian-belum-lolos`);
  }

  if (packageMode && packagePrice <= 0) redirect(`${errorPath}?error=paket-harga`);

  const rowItems = await readItemRows(formData);
  const components = rowItems.filter((item) => item.name && item.qty > 0);
  const items = packageMode
    ? buildPackageLines(packageName, packagePrice, components)
    : [
        ...(unit ? [{
          name: `Laptop ${unit.model}`,
          category: "LAPTOP",
          qty: 1,
          unitPrice: soldPrice,
          unitCost: unit.hargaModal,
          inventoryItemId: null as string | null,
          serialNumber: "",
          warrantyNote: ""
        }] : []),
        ...rowItems
      ].filter((item) => item.name && item.qty > 0);
  const licenseItems = items.filter((item) => item.category !== "LAPTOP" && item.category !== PACKAGE_CATEGORY && inferLicenseType(item.name, item.category));

  const subtotal = items.reduce((sum, item) => sum + item.qty * item.unitPrice, 0);
  if (standalone && (items.length === 0 || subtotal <= 0)) {
    redirect(`${errorPath}?error=item-wajib`);
  }
  // Modal Rp 0 pada barang berharga jual > 0 membuat laba terhitung 100% (pernah terjadi pada PC
  // rakitan & monitor). Kasir harus mengisi modalnya, atau mencentang konfirmasi kalau memang gratis.
  // Paket: harga ada di baris PAKET, jadi yang diperiksa modal tiap komponen.
  const missingCost = packageMode ? componentsMissingCost(components) : itemsMissingCost(items);
  if (missingCost.length > 0 && text(formData, "confirmZeroCost") !== "on") {
    const detail = encodeURIComponent(missingCost.map((item) => item.name).join(", ").slice(0, 200));
    redirect(`${errorPath}?error=modal-kosong&detail=${detail}`);
  }
  const marketplaceName = marketplaceNameValue(text(formData, "marketplaceName"));
  const marketplaceFee = marketplaceName ? clampMarketplaceFee(numberValue(formData, "marketplaceFee"), subtotal) : 0;
  // "Cash"/"Transfer" berarti lunas seketika -- field dpAmount cuma relevan buat metode "DP"
  // (transaksi cicil/uang muka). Kasir diarahkan mengosongkan field itu untuk Cash/Transfer
  // (lihat hint "Isi kalau DP" di form), jadi kalau dipaksa dipakai apa adanya, sisa pembayaran
  // salah tampil sebesar subtotal penuh padahal sudah lunas.
  const dpAmount = paymentMethod === "DP" ? Math.min(Math.max(0, dpAmountInput), subtotal) : subtotal;
  const totalCost = items.reduce((sum, item) => sum + item.qty * item.unitCost, 0);
  const bundleHandlingCost = hasBundledBagAndMouse(items) ? 50000 : 0;
  // Potongan admin marketplace dicatat sebagai biaya: mengurangi laba dan masuk ke harga modal nota.
  const grossProfit = subtotal - totalCost - bundleHandlingCost - marketplaceFee;
  let saleId = "";
  const invoice = invoiceNumber();

  try {
    await prisma.$transaction(async (tx) => {
      const sale = await tx.sale.create({
        data: {
          unitId: unit?.id ?? null,
          invoiceNumber: invoice,
          location,
          soldPrice: subtotal,
          costPrice: totalCost + bundleHandlingCost + marketplaceFee,
          subtotal,
          dpAmount,
          grossProfit,
          marketplaceName: marketplaceName || null,
          marketplaceFee,
          leadSource: leadSourceValue(text(formData, "leadSource")),
          packageMode,
          paymentMethod,
          buyerName: buyerName || null,
          buyerPhone: buyerPhone || null,
          buyerAddress: buyerAddress || null,
          warrantySoftware,
          warrantyHardware,
          notes: notes || null
        }
      });
      saleId = sale.id;

      if (dpAmount > 0) {
        const payer = await tx.user.findFirst({ where: { username: currentUser.username }, select: { id: true } });
        await tx.salePayment.create({
          data: {
            saleId: sale.id,
            amount: dpAmount,
            method: paymentMethod === "DP" ? "DP" : paymentMethod,
            note: paymentMethod === "DP" ? "Uang muka saat transaksi" : "Pembayaran saat transaksi",
            createdById: payer?.id ?? null
          }
        });
      }

      await tx.saleItem.createMany({
        data: items.map((item) => ({
          saleId: sale.id,
          name: item.name,
          category: item.category,
          qty: item.qty,
          unitPrice: item.unitPrice,
          unitCost: item.unitCost,
          lineTotal: item.qty * item.unitPrice,
          lineCost: item.qty * item.unitCost,
          inventoryItemId: item.inventoryItemId,
          serialNumber: item.serialNumber || null,
          warrantyNote: item.warrantyNote || null
        }))
      });

      for (const item of items) {
        if (!item.inventoryItemId) continue;
        const updated = await tx.inventoryItem.updateMany({
          where: { id: item.inventoryItemId, status: "STOCK" },
          data: { status: "SOLD", buyerName: buyerName || null, buyerPhone: buyerPhone || null }
        });
        if (updated.count === 0) throw new Error("inventaris-sudah-terjual");
      }

      if (licenseItems.length > 0) {
        const dbUser = await tx.user.findFirst({
          where: { username: currentUser.username },
          select: { id: true }
        });

        await tx.licenseRecord.createMany({
          data: licenseItems.flatMap((item) => {
            const inferredType = inferLicenseType(item.name, item.category) ?? "OTHER";
            const type = selectedLicenseType ?? inferredType;
            const version = licenseVersionInput || inferLicenseVersion(item.name, type);
            const name = licenseDisplayName(type, version);

            return Array.from({ length: item.qty }, () => ({
              name,
              licenseType: type,
              version,
              productKey: licenseProductKey || null,
              durationType: licenseDurationType,
              purchaseDate: new Date(),
              validUntil: licenseDurationType === "LIFETIME" ? null : licenseValidUntil,
              status: "ASSIGNED" as const,
              buyerName: buyerName || null,
              buyerPhone: buyerPhone || null,
              unitId: unit?.id ?? null,
              saleId: sale.id,
              laptopSeries: unit ? `${unit.nomorUnit} - ${unit.model}` : null,
              sourceItemName: item.name,
              sourceItemCategory: item.category,
              salePrice: item.unitPrice,
              costPrice: item.unitCost,
              notes: notes || null,
              createdById: dbUser?.id ?? null
            }));
          })
        });
      }

      if (unit) {
        await tx.unit.update({
          where: { id: unit.id },
          data: { soldAt: new Date() }
        });
      }
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002" && unit) {
      const activeSale = await prisma.sale.findFirst({
        where: { unitId: unit.id, voidedAt: null },
        select: { id: true }
      });
      if (activeSale) redirect(`/sales/${activeSale.id}/receipt?duplicate=1`);
    }
    if (error instanceof Error && error.message === "inventaris-sudah-terjual") {
      redirect(`${errorPath}?error=inventaris-sudah-terjual`);
    }
    redirect(`${errorPath}?error=transaksi-gagal-coba-lagi`);
  }

  await notifySaleToN8n({
    saleId,
    invoiceNumber: invoice,
    unit: unit ? `Unit ${unit.nomorUnit} - ${unit.model}` : "Non-laptop tanpa unit",
    location,
    subtotal,
    grossProfit,
    paymentMethod,
    buyerName,
    buyerPhone,
    buyerAddress
  });

  revalidatePath("/sales");
  revalidatePath("/licenses");
  revalidatePath("/");
  if (unit) revalidatePath(`/unit/${unit.id}`);
  redirect(`/sales/${saleId}/receipt`);
}

export async function updateSaleAction(saleId: string, formData: FormData) {
  const currentUser = await requireRole(["admin", "teknisi", "sales"]);
  const errorPath = `/sales/${saleId}/edit`;
  if (!entityId.safeParse(saleId).success) redirect(`${errorPath}?error=invalid-input`);

  const sale = await prisma.sale.findUnique({
    where: { id: saleId },
    select: {
      id: true, unitId: true, subtotal: true, dpAmount: true, voidedAt: true, location: true, packageMode: true, warrantySoftware: true, warrantyHardware: true,
      grossProfit: true, costPrice: true, marketplaceFee: true, marketplaceName: true, soldPrice: true,
      items: { orderBy: { createdAt: "asc" } },
      _count: { select: { payments: true } }
    }
  });
  if (!sale) redirect("/sales?error=transaksi-tidak-ditemukan");
  if (sale.voidedAt) redirect(`/sales/${saleId}/receipt?error=transaksi-dibatalkan`);

  const validation = z.object({
    paymentMethod: requiredText(40),
    buyerName: optionalText(120),
    buyerPhone: optionalText(30),
    buyerAddress: optionalText(500),
    notes: optionalText(1000)
  }).safeParse(formValues(formData));
  if (!validation.success) redirect(`${errorPath}?error=invalid-input`);

  const standalone = !sale.unitId;
  const paymentMethod = text(formData, "paymentMethod") || "Cash";
  const buyerName = text(formData, "buyerName");
  const buyerPhone = text(formData, "buyerPhone");
  const buyerAddress = text(formData, "buyerAddress");
  const notes = text(formData, "notes");
  // Item (nama, qty, harga, modal) hanya boleh diubah admin. Kalau tidak ada yang berubah, angka nota tidak disentuh.
  let nextItems: Awaited<ReturnType<typeof readItemRows>> | null = null;
  let subtotal = sale.subtotal;
  let costDelta = 0;
  if (currentUser.role === "admin" && formData.has("itemsEditable") && sale.items.length > 0) {
    const rows = (await readItemRows(formData)).filter((item) => item.name && item.qty > 0);
    const submitted = sale.packageMode
      ? buildPackageLines(cleanLineText(text(formData, "packageName"), 120), numberValue(formData, "packagePrice"), rows)
      : rows;
    if (!sameItems(sale.items, submitted)) {
      const totals = itemTotals(submitted);
      if (sale.packageMode && numberValue(formData, "packagePrice") <= 0) redirect(`${errorPath}?error=paket-harga`);
      if (submitted.length === 0 || totals.subtotal <= 0) redirect(`${errorPath}?error=item-wajib`);
      if (!standalone && !submitted.some((item) => item.category === "LAPTOP")) redirect(`${errorPath}?error=item-wajib`);
      const missingCost = sale.packageMode ? componentsMissingCost(rows) : itemsMissingCost(submitted);
      if (missingCost.length > 0 && text(formData, "confirmZeroCost") !== "on") {
        redirect(`${errorPath}?error=modal-kosong&detail=${encodeURIComponent(missingCost.map((item) => item.name).join(", ").slice(0, 200))}`);
      }
      nextItems = submitted;
      subtotal = totals.subtotal;
      // Selisih (bukan hitung ulang) supaya koreksi laba yang pernah dibuat pada nota ini tidak hilang.
      costDelta = totals.cost - itemTotals(sale.items).cost;
    }
  }
  const subtotalDelta = subtotal - sale.subtotal;

  // Kalau transaksi sudah punya riwayat pembayaran, total dibayar dikelola lewat riwayat itu
  // (tambah/hapus pembayaran di nota), bukan diedit manual di sini. Pengecualian: admin mencentang
  // "sesuaikan pembayaran" untuk membetulkan salah ketik harga pada nota yang pembayarannya cuma satu.
  const adjustPayment = Boolean(nextItems) && sale._count.payments === 1 && text(formData, "adjustPayment") === "on";
  if (nextItems && !adjustPayment && sale._count.payments > 0 && sale.dpAmount > subtotal) redirect(`${errorPath}?error=lebih-bayar`);
  const dpAmount = adjustPayment
    ? subtotal
    : sale._count.payments > 0
      ? sale.dpAmount
      : paymentMethod === "DP" ? Math.min(Math.max(0, numberValue(formData, "dpAmount")), subtotal) : subtotal;
  // Potongan marketplace memengaruhi laba, jadi cuma admin yang boleh mengubahnya (sama seperti lokasi).
  // Halaman edit lama (belum di-refresh) tidak mengirim field ini -> jangan sampai menghapus potongan yang ada.
  const canEditMarketplace = currentUser.role === "admin" && formData.has("marketplaceName");
  const marketplaceName = canEditMarketplace ? marketplaceNameValue(text(formData, "marketplaceName")) : (sale.marketplaceName ?? "");
  const marketplaceFee = canEditMarketplace
    ? (marketplaceName ? clampMarketplaceFee(numberValue(formData, "marketplaceFee"), subtotal) : 0)
    : sale.marketplaceFee;
  const feeDelta = marketplaceFee - sale.marketplaceFee;
  // Transaksi paket: garansi per komponen ada di baris item, jangan ditimpa dari form ini.
  const warrantySoftware = sale.packageMode ? sale.warrantySoftware : standalone ? "Tidak ada" : warrantyText(formData, "warrantySoftware", 3, "bulan");
  const warrantyHardware = sale.packageMode
    ? sale.warrantyHardware
    : standalone ? warrantyText(formData, "warrantyHardware", 3, "bulan", true) : warrantyText(formData, "warrantyHardware", 3, "minggu");

  const dbUser = await prisma.user.findFirst({ where: { username: currentUser.username }, select: { id: true } });
  // Cuma admin yang boleh koreksi lokasi transaksi -- ini nentuin kop nota (FS Comp/FS.ID) dan
  // ikut dipakai hitung bagi hasil Wiradesa/Kajen di halaman Finance, jadi tidak boleh diubah
  // sembarangan oleh teknisi/sales lewat form ini (field-nya sendiri juga tidak dirender untuk
  // role selain admin, ini jaring pengaman kalau ada yang submit manual).
  const requestedLocation = text(formData, "location");
  const location: SaleLocation = currentUser.role === "admin" && (requestedLocation === "KAJEN" || requestedLocation === "WIRADESA")
    ? requestedLocation
    : sale.location;

  const saleData = {
    location,
    paymentMethod,
    buyerName: buyerName || null,
    buyerPhone: buyerPhone || null,
    buyerAddress: buyerAddress || null,
    dpAmount,
    subtotal,
    soldPrice: sale.soldPrice + subtotalDelta,
    marketplaceName: marketplaceName || null,
    marketplaceFee,
    grossProfit: sale.grossProfit + subtotalDelta - costDelta - feeDelta,
    costPrice: sale.costPrice + costDelta + feeDelta,
    warrantySoftware,
    warrantyHardware,
    notes: notes || null,
    lastEditedById: dbUser?.id ?? null,
    lastEditedAt: new Date()
  };

  try {
    await prisma.$transaction(async (tx) => {
      await tx.sale.update({ where: { id: saleId }, data: saleData });
      if (adjustPayment) await tx.salePayment.updateMany({ where: { saleId }, data: { amount: subtotal } });
      if (!nextItems) return;

      const linkedBefore = sale.items.flatMap((item) => (item.inventoryItemId ? [item.inventoryItemId] : []));
      const linkedAfter = nextItems.flatMap((item) => (item.inventoryItemId ? [item.inventoryItemId] : []));
      // Barang yang dikeluarkan dari nota kembali jadi stok.
      const released = linkedBefore.filter((id) => !linkedAfter.includes(id));
      if (released.length > 0) {
        await tx.inventoryItem.updateMany({ where: { id: { in: released }, status: "SOLD" }, data: { status: "STOCK", buyerName: null, buyerPhone: null } });
      }
      for (const id of linkedAfter.filter((value) => !linkedBefore.includes(value))) {
        const updated = await tx.inventoryItem.updateMany({
          where: { id, status: "STOCK" },
          data: { status: "SOLD", buyerName: buyerName || null, buyerPhone: buyerPhone || null }
        });
        if (updated.count === 0) throw new Error("inventaris-sudah-terjual");
      }

      // Tulis ulang barisnya dengan waktu berurutan supaya urutan di nota sama dengan urutan di form.
      const baseTime = Math.min(...sale.items.map((item) => item.createdAt.getTime()));
      await tx.saleItem.deleteMany({ where: { saleId } });
      await tx.saleItem.createMany({
        data: nextItems.map((item, index) => ({
          saleId,
          name: item.name,
          category: item.category,
          qty: item.qty,
          unitPrice: item.unitPrice,
          unitCost: item.unitCost,
          lineTotal: item.qty * item.unitPrice,
          lineCost: item.qty * item.unitCost,
          inventoryItemId: item.inventoryItemId,
          serialNumber: item.serialNumber || null,
          warrantyNote: item.warrantyNote || null,
          createdAt: new Date(baseTime + index)
        }))
      });
    });
  } catch (error) {
    if (error instanceof Error && error.message === "inventaris-sudah-terjual") redirect(`${errorPath}?error=inventaris-sudah-terjual`);
    redirect(`${errorPath}?error=gagal-simpan`);
  }

  revalidatePath(`/sales/${saleId}/receipt`);
  revalidatePath(`/nota/${saleId}`);
  revalidatePath("/sales");
  revalidatePath("/sales/non-laptop");
  revalidatePath("/sales/piutang");
  redirect(`/sales/${saleId}/receipt?success=updated`);
}

export async function voidSaleAction(saleId: string, formData: FormData) {
  await requireRole(["admin"]);
  if (!entityId.safeParse(saleId).success) redirect("/sales?error=invalid-input");
  const reason = text(formData, "voidReason") || "Transaksi dibatalkan";

  const sale = await prisma.sale.findUnique({ where: { id: saleId } });
  if (!sale) {
    redirect("/sales?error=transaksi-tidak-ditemukan");
  }

  await prisma.$transaction(async (tx) => {
    await tx.sale.update({
      where: { id: saleId },
      data: {
        voidedAt: new Date(),
        voidReason: reason
      }
    });

    if (sale.unitId) {
      const otherActiveSale = await tx.sale.findFirst({
        where: { unitId: sale.unitId, voidedAt: null, NOT: { id: saleId } },
        select: { id: true }
      });
      if (!otherActiveSale) {
        await tx.unit.update({ where: { id: sale.unitId }, data: { soldAt: null } });
      }
    }
  });

  revalidatePath("/sales");
  revalidatePath("/");
  if (sale.unitId) revalidatePath(`/unit/${sale.unitId}`);
  revalidatePath(`/sales/${saleId}/receipt`);
  redirect("/sales?voided=1");
}

export async function restoreSaleAction(saleId: string) {
  await requireRole(["admin"]);
  if (!entityId.safeParse(saleId).success) redirect("/sales?error=invalid-input");

  const sale = await prisma.sale.findUnique({ where: { id: saleId } });
  if (!sale) {
    redirect("/sales?error=transaksi-tidak-ditemukan");
  }

  if (!sale.voidedAt) {
    redirect("/sales?error=transaksi-masih-aktif");
  }

  const activeSaleForUnit = sale.unitId ? await prisma.sale.findFirst({
    where: {
      unitId: sale.unitId,
      voidedAt: null,
      NOT: { id: saleId }
    },
    select: { id: true }
  }) : null;

  if (activeSaleForUnit) {
    redirect("/sales?error=unit-sudah-terjual-lagi");
  }

  try {
    await prisma.$transaction(async (tx) => {
      await tx.sale.update({
        where: { id: saleId },
        data: {
          voidedAt: null,
          voidReason: null
        }
      });

      if (sale.unitId) {
        await tx.unit.update({ where: { id: sale.unitId }, data: { soldAt: sale.soldAt } });
      }
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      redirect("/sales?error=unit-sudah-terjual-lagi");
    }
    throw error;
  }

  revalidatePath("/sales");
  revalidatePath("/");
  if (sale.unitId) revalidatePath(`/unit/${sale.unitId}`);
  revalidatePath(`/sales/${saleId}/receipt`);
  redirect("/sales?restored=1");
}

function paymentReturnPath(saleId: string, formData: FormData) {
  return text(formData, "returnTo") === "piutang" ? "/sales/piutang" : `/sales/${saleId}/receipt`;
}

function withParam(path: string, key: string, value: string) {
  return `${path}${path.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;
}

// Catat pembayaran lanjutan (pelunasan / cicilan) pada transaksi yang sama -- jangan bikin transaksi baru,
// supaya omzet dan laba tidak terhitung dobel.
export async function addSalePaymentAction(saleId: string, formData: FormData) {
  const currentUser = await requireRole(["admin", "teknisi", "sales"]);
  const backTo = paymentReturnPath(saleId, formData);
  if (!entityId.safeParse(saleId).success) redirect(withParam(backTo, "error", "invalid-input"));

  const amount = Math.round(numberValue(formData, "amount"));
  const methodInput = text(formData, "method");
  const method = (PAYMENT_METHODS as readonly string[]).includes(methodInput) ? methodInput : "Cash";
  const note = text(formData, "note").slice(0, 300);
  const paidAt = dateValue(text(formData, "paidAt")) ?? new Date();
  if (!Number.isFinite(amount) || amount <= 0) redirect(withParam(backTo, "error", "jumlah-pembayaran-tidak-valid"));

  const sale = await prisma.sale.findUnique({
    where: { id: saleId },
    select: { id: true, subtotal: true, dpAmount: true, paymentMethod: true, voidedAt: true, _count: { select: { payments: true } } }
  });
  if (!sale) redirect(withParam(backTo, "error", "transaksi-tidak-ditemukan"));
  if (sale.voidedAt) redirect(withParam(backTo, "error", "transaksi-dibatalkan"));
  // Transaksi lama Cash/Transfer tanpa DP dianggap sudah lunas (lihat isReceivable di lib/sale-payments).
  const remaining = paymentStatus({ paymentMethod: sale.paymentMethod, subtotal: sale.subtotal, dpAmount: sale.dpAmount, paymentCount: sale._count.payments }).remaining;
  if (remaining <= 0) redirect(withParam(backTo, "error", "sudah-lunas"));
  if (amount > remaining) redirect(withParam(backTo, "error", "melebihi-sisa"));

  const payer = await prisma.user.findFirst({ where: { username: currentUser.username }, select: { id: true } });
  try {
    await prisma.$transaction(async (tx) => {
      // updateMany + syarat dpAmount lama = pengaman kalau dua orang menyimpan pembayaran bersamaan.
      const updated = await tx.sale.updateMany({
        where: { id: sale.id, voidedAt: null, dpAmount: sale.dpAmount },
        data: { dpAmount: sale.dpAmount + amount }
      });
      if (updated.count === 0) throw new Error("pembayaran-bentrok");
      await tx.salePayment.create({
        data: { saleId: sale.id, amount, method, paidAt, note: note || null, createdById: payer?.id ?? null }
      });
    });
  } catch {
    redirect(withParam(backTo, "error", "pembayaran-gagal-coba-lagi"));
  }

  revalidatePath(`/sales/${saleId}/receipt`);
  revalidatePath(`/nota/${saleId}`);
  revalidatePath("/sales");
  revalidatePath("/sales/piutang");
  revalidatePath("/finance");
  redirect(withParam(backTo, "success", "payment-added"));
}

// Hapus pembayaran yang salah catat (admin saja). Total dibayar otomatis dikurangi.
export async function deleteSalePaymentAction(paymentId: string, formData: FormData) {
  await requireRole(["admin"]);
  if (!entityId.safeParse(paymentId).success) redirect("/sales?error=invalid-input");

  const payment = await prisma.salePayment.findUnique({ where: { id: paymentId }, select: { id: true, saleId: true, amount: true } });
  if (!payment) redirect("/sales?error=transaksi-tidak-ditemukan");
  const backTo = paymentReturnPath(payment.saleId, formData);

  await prisma.$transaction(async (tx) => {
    await tx.salePayment.delete({ where: { id: payment.id } });
    const sale = await tx.sale.findUnique({ where: { id: payment.saleId }, select: { dpAmount: true } });
    if (sale) {
      await tx.sale.update({ where: { id: payment.saleId }, data: { dpAmount: Math.max(0, sale.dpAmount - payment.amount) } });
    }
  });

  revalidatePath(`/sales/${payment.saleId}/receipt`);
  revalidatePath(`/nota/${payment.saleId}`);
  revalidatePath("/sales");
  revalidatePath("/sales/piutang");
  revalidatePath("/finance");
  redirect(withParam(backTo, "success", "payment-removed"));
}
