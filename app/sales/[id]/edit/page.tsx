import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, Save } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/session";
import { MARKETPLACES } from "@/lib/sale-payments";
import { updateSaleAction } from "../../actions";
import { FlashNotice } from "@/app/FlashNotice";
import { PACKAGE_CATEGORY, warrantyLabel } from "@/lib/pc-package";
import { NonLaptopItems, type InitialItem } from "../../non-laptop/NonLaptopItems";
import "../../kasir.css";

function parseWarranty(value: string, fallbackUnit: "minggu" | "bulan") {
  if (value === "Tidak ada") return { amount: null as number | null, unit: fallbackUnit };
  const match = value.match(/^(\d+)\s+(minggu|bulan)/i);
  if (!match) return { amount: 3, unit: fallbackUnit };
  return { amount: Number(match[1]), unit: match[2].toLowerCase() as "minggu" | "bulan" };
}

export default async function EditSalePage({ params, searchParams }: { params: { id: string }; searchParams?: { error?: string; detail?: string } }) {
  const currentUser = await requireRole(["admin", "teknisi", "sales"]);

  const sale = await prisma.sale.findUnique({
    where: { id: params.id },
    select: {
      id: true,
      invoiceNumber: true,
      unitId: true,
      voidedAt: true,
      location: true,
      paymentMethod: true,
      buyerName: true,
      buyerPhone: true,
      buyerAddress: true,
      dpAmount: true,
      subtotal: true,
      warrantySoftware: true,
      warrantyHardware: true,
      notes: true,
      marketplaceName: true,
      marketplaceFee: true,
      packageMode: true,
      _count: { select: { payments: true } },
      items: { orderBy: { createdAt: "asc" } },
      unit: { select: { nomorUnit: true, model: true } }
    }
  });
  if (!sale) notFound();
  if (sale.voidedAt) redirect(`/sales/${sale.id}/receipt`);

  const standalone = !sale.unitId;
  const softwareWarranty = parseWarranty(sale.warrantySoftware, "bulan");
  const hardwareWarranty = parseWarranty(sale.warrantyHardware, standalone ? "bulan" : "minggu");

  const errorMessages: Record<string, string> = {
    "invalid-input": "Data belum valid. Periksa metode bayar dan isian lainnya.",
    "item-wajib": "Nota harus punya minimal satu item dengan qty dan harga jual lebih dari nol.",
    "paket-harga": "Isi harga paket (total) lebih dari nol.",
    "modal-kosong": `Modal belum diisi untuk: ${searchParams?.detail ?? "item berbayar"}. Isi Modal/pcs atau centang "Modal item memang Rp 0".`,
    "lebih-bayar": "Total baru lebih kecil dari uang yang sudah masuk. Kalau ini salah ketik harga, centang \"Sesuaikan pembayaran\"; kalau tidak, hapus dulu pembayarannya di halaman nota.",
    "inventaris-sudah-terjual": "Salah satu barang inventaris yang dipilih sudah terjual. Periksa ulang pilihan barang.",
    "gagal-simpan": "Perubahan gagal disimpan. Coba lagi."
  };
  const message = searchParams?.error ? errorMessages[searchParams.error] ?? "" : "";

  // Edit item hanya untuk admin. Nota lama tanpa baris item tidak bisa diedit itemnya.
  const canEditItems = currentUser.role === "admin" && sale.items.length > 0;
  const linkedIds = sale.items.flatMap((item) => (item.inventoryItemId ? [item.inventoryItemId] : []));
  const stockItems = canEditItems
    ? await prisma.inventoryItem.findMany({
        where: { OR: [{ status: "STOCK" }, { id: { in: linkedIds } }] },
        orderBy: { name: "asc" },
        select: { id: true, name: true, serialNumber: true, costPrice: true, warrantyDuration: true, warrantyDurationUnit: true }
      })
    : [];
  const packageLine = sale.packageMode ? sale.items.find((item) => item.category === PACKAGE_CATEGORY) : undefined;
  const rows: InitialItem[] = sale.items
    .filter((item) => item !== packageLine)
    .map((item) => ({
      name: item.name,
      inventoryId: item.inventoryItemId ?? "",
      category: item.category,
      qty: String(item.qty),
      price: String(item.unitPrice),
      cost: String(item.unitCost),
      serial: item.serialNumber ?? "",
      warranty: item.warrantyNote ?? "",
      locked: item.category === "LAPTOP"
    }));

  return (
    <section className="pageStack">
      <div className="sectionTitle">
        <div>
          <Link className="backLink" href={`/sales/${sale.id}/receipt`}><ArrowLeft size={16} /> Kembali ke nota</Link>
          <p className="eyebrow">Edit Nota</p>
          <h1>{sale.invoiceNumber}</h1>
          <p className="bodyText">
            {sale.unit ? `Unit ${sale.unit.nomorUnit} - ${sale.unit.model}` : "Transaksi non-laptop"}. {canEditItems ? "Item, qty, harga, modal, serial number, dan garansi per baris bisa diubah di sini." : "Item, qty, dan harga hanya bisa diubah admin."}
          </p>
        </div>
      </div>

      <FlashNotice message={message} tone="error" queryKeys={["error"]} />

      <form className="panel formGrid" action={updateSaleAction.bind(null, sale.id)}>
        {currentUser.role === "admin" ? (
          <label>Lokasi transaksi / kop nota
            <select name="location" defaultValue={sale.location}>
              <option value="WIRADESA">Wiradesa / FS Comp</option>
              <option value="KAJEN">Kajen / FS.ID</option>
            </select>
            <small className="formHint">Cuma admin yang bisa koreksi ini. Ganti kop nota dan ikut mengubah perhitungan bagi hasil Wiradesa/Kajen di halaman Finance.</small>
          </label>
        ) : null}
        <div className="numberGrid">
          <label>Metode bayar
            <select name="paymentMethod" defaultValue={sale.paymentMethod}>
              <option>Cash</option><option>Transfer</option><option>DP</option>
            </select>
          </label>
          <label>DP / uang masuk
            <input name="dpAmount" type="number" inputMode="numeric" min="0" step="1000" defaultValue={sale.dpAmount} readOnly={sale._count.payments > 0} />
            {sale._count.payments > 0 ? <small className="formHint">Sudah ada riwayat pembayaran. Tambah atau hapus pembayaran lewat panel Pembayaran di halaman nota.</small> : null}
          </label>
        </div>

        {currentUser.role === "admin" ? (
          <div className="numberGrid">
            <label>Channel penjualan
              <select name="marketplaceName" defaultValue={sale.marketplaceName ?? ""}>
                <option value="">Langsung (toko)</option>
                {MARKETPLACES.map((marketplace) => <option key={marketplace}>{marketplace}</option>)}
              </select>
            </label>
            <label>Potongan admin marketplace (Rp)
              <input name="marketplaceFee" type="number" inputMode="numeric" min="0" step="1000" defaultValue={sale.marketplaceFee} />
              <small className="formHint">Mengurangi laba otomatis. Cuma admin yang bisa mengubahnya.</small>
            </label>
          </div>
        ) : null}

        <div className="numberGrid">
          <label>Nama pembeli<input name="buyerName" defaultValue={sale.buyerName ?? ""} /></label>
          <label>No. WhatsApp pembeli<input name="buyerPhone" defaultValue={sale.buyerPhone ?? ""} /></label>
        </div>

        <label>Alamat pembeli<input name="buyerAddress" defaultValue={sale.buyerAddress ?? ""} /></label>

        {sale.packageMode ? (
          <small className="formHint">Transaksi paket: garansi dan serial number dicatat per komponen di baris item, jadi tidak diubah dari form ini.</small>
        ) : standalone ? (
          <>
            <div className="numberGrid">
              <label>Garansi hardware<input name="warrantyHardwareAmount" type="number" min="0" defaultValue={hardwareWarranty.amount ?? ""} /></label>
              <label>Periode<select name="warrantyHardwareUnit" defaultValue={hardwareWarranty.unit}><option value="minggu">Minggu</option><option value="bulan">Bulan</option></select></label>
            </div>
            <small className="formHint">Kosongkan Garansi hardware kalau barang/jasa ini memang tidak ada garansi.</small>
          </>
        ) : (
          <>
            <div className="numberGrid">
              <label>Garansi software<input name="warrantySoftwareAmount" type="number" min="1" defaultValue={softwareWarranty.amount ?? 3} /></label>
              <label>Periode software<select name="warrantySoftwareUnit" defaultValue={softwareWarranty.unit}><option value="minggu">Minggu</option><option value="bulan">Bulan</option></select></label>
            </div>
            <div className="numberGrid">
              <label>Garansi hardware<input name="warrantyHardwareAmount" type="number" min="1" defaultValue={hardwareWarranty.amount ?? 3} /></label>
              <label>Periode hardware<select name="warrantyHardwareUnit" defaultValue={hardwareWarranty.unit}><option value="minggu">Minggu</option><option value="bulan">Bulan</option></select></label>
            </div>
          </>
        )}

        {canEditItems ? (
          <>
            <input type="hidden" name="itemsEditable" value="1" />
            <NonLaptopItems
              stockItems={stockItems.map((item) => ({ id: item.id, name: item.name, serialNumber: item.serialNumber ?? "", costPrice: item.costPrice, warranty: warrantyLabel(item.warrantyDuration, item.warrantyDurationUnit) }))}
              edit={{ rows, packageMode: sale.packageMode, packageName: packageLine?.name ?? "", packagePrice: packageLine?.unitPrice ?? 0 }}
            />
            {sale._count.payments === 1 ? (
              <label className="checkTile">
                <input type="checkbox" name="adjustPayment" />
                Sesuaikan pembayaran dengan total baru (untuk membetulkan salah ketik; nota jadi lunas)
              </label>
            ) : null}
            <small className="formHint">Kalau total naik dan opsi di atas tidak dicentang, selisihnya tampil sebagai sisa tagihan dan dicatat lewat panel Pembayaran di nota. Data lisensi di menu Lisensi tidak ikut berubah.</small>
          </>
        ) : null}

        <label>Catatan<textarea name="notes" defaultValue={sale.notes ?? ""} /></label>

        <div className="buttonRow">
          <button className="primaryButton" type="submit"><Save size={16} /> Simpan Perubahan</button>
          <Link className="secondaryButton" href={`/sales/${sale.id}/receipt`}>Batal</Link>
        </div>
      </form>
    </section>
  );
}
