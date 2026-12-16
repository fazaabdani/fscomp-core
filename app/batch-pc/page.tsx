import { CalendarDays, FileClock, PackagePlus, Plus, ReceiptText, Search } from "lucide-react";
import Link from "next/link";
import { formatRupiah } from "@/lib/api";
import { canEditBatch, canViewPrice } from "@/lib/auth";
import { getPcBatches, pcDueText, pcPaymentTone } from "@/lib/pc-batch-data";
import { getCurrentUser } from "@/lib/session";
import { FlashNotice } from "../FlashNotice";
import "../batch-psi/batch.css";
import { deletePcBatchAction } from "./actions";
import { DeletePcBatchButton } from "./DeletePcBatchButton";

function includesText(value: unknown, q: string) {
  return String(value ?? "").toLowerCase().includes(q);
}

const FLASH: Record<string, string> = {
  created: "Batch PC berhasil dibuat. Tambahkan barangnya lewat tombol Tambah Barang.",
  updated: "Batch PC berhasil diperbarui.",
  deleted: "Batch PC berhasil dihapus."
};

const ERRORS: Record<string, string> = {
  "not-found": "Batch PC tidak ditemukan.",
  confirm: "Konfirmasi hapus batch gagal. Username login tidak cocok.",
  "has-items": "Batch masih berisi barang, jadi tidak bisa dihapus. Pindahkan atau hapus barangnya dari Inventori dulu.",
  "invalid-input": "Data tidak valid."
};

export default async function BatchPcPage({ searchParams }: { searchParams?: { q?: string; saved?: string; error?: string } }) {
  const currentUser = await getCurrentUser();
  const canManage = currentUser ? canEditBatch(currentUser) : false;
  const canSeePrice = currentUser ? canViewPrice(currentUser) : false;
  const { connected, batches } = await getPcBatches();
  const q = (searchParams?.q ?? "").trim().toLowerCase();
  const message = searchParams?.error ? ERRORS[searchParams.error] ?? "" : FLASH[searchParams?.saved ?? ""] ?? "";

  return (
    <section className="pageStack">
      <div className="sectionTitle">
        <div>
          <p className="eyebrow">Batch PC</p>
          <h1>Batch PC second dan barang non-laptop</h1>
          <p className="bodyText">Terpisah dari batch laptop, jadi angka laptop tidak tercampur. Satu nota supplier boleh berisi PC, monitor, dan aksesoris.</p>
        </div>
        {canManage ? (
          <div className="buttonRow noMargin">
            <Link className="secondaryButton" href="/batch-psi">Batch Laptop</Link>
            <Link className="primaryButton" href="/batch-pc/new"><Plus size={17} /> Tambah Batch PC</Link>
          </div>
        ) : (
          <Link className="secondaryButton" href="/login">Login admin/teknisi</Link>
        )}
      </div>

      <FlashNotice message={message} tone={searchParams?.error ? "error" : "success"} queryKeys={["error", "saved"]} />

      {!connected ? (
        <div className="infoBox dangerInfo">Data batch PC belum bisa dimuat. Muat ulang halaman ini sebentar lagi, atau hubungi admin teknis kalau berlanjut.</div>
      ) : null}

      <form className="batchFilter" action="/batch-pc" role="search">
        <input name="q" type="search" defaultValue={searchParams?.q ?? ""} placeholder="Cari nomor batch, supplier, nama barang, spek" aria-label="Cari batch PC atau barang" />
        <button className="primaryButton" type="submit"><Search size={16} /> Cari</button>
        {q ? <Link className="secondaryButton" href="/batch-pc">Reset</Link> : null}
      </form>

      <div className="batchManagement">
        {connected && batches.length === 0 ? (
          <div className="emptyState">Belum ada batch PC. Buat batch pertama lewat tombol Tambah Batch PC.</div>
        ) : null}
        {batches.map((batch) => {
          const matchesBatch = q ? [batch.nomorBatch, batch.supplier, batch.tanggalMasuk, batch.tanggalTempo, batch.statusPembayaran, batch.catatan].some((value) => includesText(value, q)) : true;
          const items = q && !matchesBatch
            ? batch.items.filter((item) => [item.name, item.spec, item.kindLabel, item.status].some((value) => includesText(value, q)))
            : batch.items;
          if (q && !matchesBatch && items.length === 0) return null;
          return (
            <details className="batchCard" key={batch.id} open={Boolean(q)}>
              <summary className="batchSummary">
                <span className="batchSumCode">{batch.nomorBatch}</span>
                <strong className="batchSumName">{batch.supplier}</strong>
                <span className="batchSumDates">Masuk {batch.tanggalMasuk} · {batch.titipJual ? "Titip jual" : `Tempo ${batch.tanggalTempo}`}</span>
                <span className="batchSumCount">{batch.items.length} barang · {batch.stockCount} stok</span>
                {canSeePrice ? <span className="batchSumModal">{formatRupiah(batch.totalModal)}</span> : null}
                <span className={`statusPill ${pcPaymentTone[batch.statusPembayaran] ?? "yellow"}`}>{batch.statusPembayaran}</span>
                <span className="batchSumChevron" aria-hidden="true" />
              </summary>
              <div className="batchBody">
                <div className="batchMeta">
                  <span><CalendarDays size={16} /> Masuk {batch.tanggalMasuk}</span>
                  {batch.titipJual ? (
                    <span><FileClock size={16} /> Titip jual: dibayar setelah terjual</span>
                  ) : (
                    <span><FileClock size={16} /> Tempo {batch.tanggalTempo}{batch.statusPembayaran === "Lunas" ? "" : ` (${pcDueText(batch.dueDays)})`}</span>
                  )}
                  <span><ReceiptText size={16} /> {batch.items.length} barang: {batch.stockCount} stok, {batch.soldCount} terjual</span>
                  {batch.oldestStockDays !== null ? <span><ReceiptText size={16} /> Stok tertua {batch.oldestStockDays} hari</span> : null}
                  {canSeePrice ? <span><ReceiptText size={16} /> Modal batch {formatRupiah(batch.totalModal)}</span> : null}
                  {canSeePrice && batch.stockCount > 0 ? <span><ReceiptText size={16} /> Modal tertahan di stok {formatRupiah(batch.stockModal)}</span> : null}
                  {canSeePrice && batch.soldCount > 0 ? <span><ReceiptText size={16} /> Selisih terjual {formatRupiah(batch.soldProfit)}</span> : null}
                  {canSeePrice && (batch.titipJual || batch.sudahDibayar > 0) ? <span><ReceiptText size={16} /> Sudah dibayar {formatRupiah(batch.sudahDibayar)}{batch.titipJual ? ` dari modal terjual ${formatRupiah(batch.soldModal)}` : ""}</span> : null}
                </div>
                {batch.catatan ? <p className="bodyText">{batch.catatan}</p> : null}

                {items.length === 0 ? (
                  <div className="emptyState">Belum ada barang di batch ini.</div>
                ) : (
                  <div className="paymentRows">
                    {items.map((item) => (
                      <div className="unitRow" key={item.id}>
                        <span className="unitNumber">{item.kindLabel}</span>
                        <span>
                          <Link href={`/inventory/${item.id}/edit`}><strong>{item.name}</strong></Link>
                          <small>{[item.condition, item.spec].filter(Boolean).join(" / ")}</small>
                        </span>
                        <div className="unitBadgeStack">
                          <span className={`statusPill ${item.statusCode === "SOLD" ? "green" : item.statusCode === "STOCK" ? "yellow" : "red"}`}>{item.status}</span>
                          {item.ageDays !== null ? <span className="statusPill photoPill">{item.ageDays} hari di stok</span> : null}
                          {canSeePrice ? <span>{formatRupiah(item.costPrice)}{item.salePrice ? ` → ${formatRupiah(item.salePrice)}` : ""}</span> : null}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {canManage ? (
                  <div className="batchActions">
                    <Link className="primaryButton" href={`/inventory?pcBatch=${batch.id}`}><PackagePlus size={16} /> Tambah Barang</Link>
                    {currentUser?.role === "admin" ? <Link className="secondaryButton" href={`/batch-pc/${batch.id}/payment`}>Rekap Pembayaran</Link> : null}
                    <Link className="secondaryButton" href={`/batch-pc/${batch.id}/edit`}>Edit Batch</Link>
                    {currentUser?.role === "admin" && batch.items.length === 0 ? (
                      <form className="batchTrash" action={deletePcBatchAction.bind(null, batch.id)}>
                        <DeletePcBatchButton batchLabel={batch.nomorBatch} currentUsername={currentUser.username} />
                      </form>
                    ) : null}
                  </div>
                ) : (
                  <div className="infoBox">Login sebagai admin atau teknisi untuk mengubah batch.</div>
                )}
              </div>
            </details>
          );
        })}
      </div>
    </section>
  );
}
