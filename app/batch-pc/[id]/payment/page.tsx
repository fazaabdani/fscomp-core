import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { formatRupiah } from "@/lib/api";
import { getPcBatchPaymentSummary, pcDueText } from "@/lib/pc-batch-data";
import { requireRole } from "@/lib/session";
import { PrintPaymentButton } from "../../../batch-psi/[id]/payment/PrintPaymentButton";

export default async function PcBatchPaymentPage({ params }: { params: { id: string } }) {
  await requireRole(["admin"]);
  const summary = await getPcBatchPaymentSummary(params.id);
  if (!summary) notFound();

  return (
    <section className="pageStack paymentPage">
      <div className="printHidden">
        <Link className="backLink" href="/batch-pc"><ArrowLeft size={16} /> Kembali ke Batch PC</Link>
      </div>

      <div className="paymentHeader">
        <div>
          <p className="eyebrow">Rekap pembayaran supplier (Batch PC)</p>
          <h1>{summary.nomorBatch}</h1>
          <p>{summary.supplier} / Masuk {summary.tanggalMasuk} / {summary.titipJual ? "Titip jual (dibayar setelah terjual)" : `Tempo ${summary.tanggalTempo}${summary.isPaid ? "" : ` (${pcDueText(summary.dueDays)})`}`} / {summary.statusPembayaran}</p>
        </div>
        <PrintPaymentButton />
      </div>

      <section className="paymentSummary">
        <div>
          <span>Total modal batch</span>
          <strong>{formatRupiah(summary.totalModal)}</strong>
        </div>
        <div>
          <span>{summary.titipJual ? "Modal barang terjual (ditagih)" : "Barang dibayar"}</span>
          <strong>{summary.titipJual ? formatRupiah(summary.totalBillable) : `${summary.payableItems.length} barang`}</strong>
        </div>
        {summary.titipJual ? (
          <div>
            <span>Belum terjual (belum ditagih)</span>
            <strong>{formatRupiah(summary.totalPending)}</strong>
          </div>
        ) : null}
        <div>
          <span>Barang ditahan</span>
          <strong>{formatRupiah(summary.totalHeld)}</strong>
        </div>
        <div>
          <span>Stok / terjual</span>
          <strong>{summary.stockCount} / {summary.soldCount}</strong>
        </div>
        <div>
          <span>Sudah dibayar</span>
          <strong>{formatRupiah(summary.sudahDibayar)}</strong>
        </div>
        <div className="netTransfer">
          <span>{summary.isPaid ? "Lunas, sisa tagihan" : summary.titipJual ? "Perlu disetor ke supplier" : "Perlu ditransfer"}</span>
          <strong>{formatRupiah(summary.isPaid ? 0 : summary.sisa)}</strong>
        </div>
      </section>

      <section className="panel">
        <div className="panelHeader">
          <div>
            <p className="eyebrow">{summary.titipJual ? "Barang terjual" : "Barang normal"}</p>
            <h2>{summary.titipJual ? "Ditagih supplier (modal barang terjual)" : "Dibayarkan ke supplier"}</h2>
          </div>
        </div>
        <div className="paymentRows">
          {summary.payableItems.map((item) => (
            <div className="paymentRow" key={item.id}>
              <span>{item.kindLabel}</span>
              <div>
                <strong>{item.name}</strong>
                <small>{[item.condition, item.spec, item.status].filter(Boolean).join(" / ")}</small>
              </div>
              <b>{formatRupiah(item.costPrice)}</b>
            </div>
          ))}
          {summary.payableItems.length === 0 ? <div className="emptyState">{summary.titipJual ? "Belum ada barang yang terjual." : "Belum ada barang di batch ini."}</div> : null}
        </div>
      </section>

      {summary.titipJual && summary.pendingItems.length > 0 ? (
        <section className="panel">
          <div className="panelHeader">
            <div>
              <p className="eyebrow">Belum terjual</p>
              <h2>Belum ditagih (titip jual)</h2>
            </div>
          </div>
          <div className="paymentRows">
            {summary.pendingItems.map((item) => (
              <div className="paymentRow" key={item.id}>
                <span>{item.kindLabel}</span>
                <div>
                  <strong>{item.name}</strong>
                  <small>{[item.condition, item.spec, item.status].filter(Boolean).join(" / ")}</small>
                </div>
                <b>{formatRupiah(item.costPrice)}</b>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section className="panel">
        <div className="panelHeader">
          <div>
            <p className="eyebrow">Barang problem</p>
            <h2>Ditahan / dipotong dari pembayaran</h2>
          </div>
        </div>
        <div className="paymentRows">
          {summary.heldItems.map((item) => (
            <div className="paymentRow problemPaymentRow" key={item.id}>
              <span>{item.kindLabel}</span>
              <div>
                <strong>{item.name}</strong> <small>{[item.condition, item.spec].filter(Boolean).join(" / ")}</small>
                <p className="paymentProblemText"><em>{item.status}</em> {item.note || "Belum ada keterangan problem."}</p>
              </div>
              <b>{formatRupiah(item.costPrice)}</b>
            </div>
          ))}
          {summary.heldItems.length === 0 ? <div className="emptyState">Tidak ada barang problem.</div> : null}
        </div>
      </section>

      {summary.catatan ? (
        <section className="paymentNote">
          <strong>Catatan batch</strong>
          <p>{summary.catatan}</p>
        </section>
      ) : null}

      <section className="paymentNote">
        <strong>Catatan</strong>
        <p>{summary.titipJual ? "Batch titip jual: yang ditagih hanya modal barang yang sudah terjual, dikurangi yang sudah disetor. Barang belum terjual tidak menjadi kewajiban sampai laku." : "Nominal transfer dihitung dari modal semua barang di batch ini kecuali yang berstatus rusak/problem, hilang, atau retur distributor, dikurangi yang sudah dibayar."} Barang yang ditahan menunggu keputusan retur, potongan, atau perbaikan.</p>
      </section>
    </section>
  );
}
