import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getPcBatchForEdit } from "@/lib/pc-batch-data";
import { requireRole } from "@/lib/session";
import { supplierNameOptions } from "@/lib/supplier-data";
import { updatePcBatchAction } from "../../actions";

const ERRORS: Record<string, string> = {
  "invalid-input": "Data batch belum valid. Periksa semua field wajib.",
  "tempo-sebelum-masuk": "Tanggal tempo tidak boleh sebelum tanggal masuk.",
  duplicate: "Nomor batch itu sudah dipakai batch lain."
};

export default async function EditPcBatchPage({ params, searchParams }: { params: { id: string }; searchParams?: { error?: string } }) {
  await requireRole(["admin", "teknisi"]);
  const supplierOptions = await supplierNameOptions().catch(() => [] as string[]);
  const batch = await getPcBatchForEdit(params.id);
  if (!batch) notFound();

  return (
    <section className="pageStack narrowPage">
      <Link className="backLink" href="/batch-pc"><ArrowLeft size={16} /> Kembali ke Batch PC</Link>
      <div className="sectionTitle">
        <div>
          <p className="eyebrow">Edit Batch PC</p>
          <h1>{batch.nomorBatch}</h1>
          <p className="bodyText">{batch.itemCount} barang di batch ini.</p>
        </div>
      </div>

      {searchParams?.error ? <div className="infoBox dangerInfo">{ERRORS[searchParams.error] ?? ERRORS["invalid-input"]}</div> : null}

      <form className="panel formGrid" action={updatePcBatchAction.bind(null, batch.id)}>
        <label>Nomor Batch<input name="nomorBatch" defaultValue={batch.nomorBatch} required /></label>
        <label>Supplier<input name="supplier" list="supplierOptions" defaultValue={batch.supplier} required /></label>
        <datalist id="supplierOptions">{supplierOptions.map((name) => <option key={name} value={name} />)}</datalist>
        <div className="numberGrid">
          <label>Tanggal Masuk<input name="tanggalMasuk" type="date" defaultValue={batch.tanggalMasuk} required /></label>
          <label>Tanggal Tempo<input name="tanggalTempo" type="date" defaultValue={batch.tanggalTempo} required /></label>
        </div>
        <label>Status Pembayaran
          <select name="statusPembayaran" defaultValue={batch.statusPembayaran}>
            <option>Belum jatuh tempo</option>
            <option>Mendekati tempo</option>
            <option>Butuh follow up</option>
            <option>Lunas</option>
          </select>
        </label>
        <label>Catatan<textarea name="catatan" defaultValue={batch.catatan} /></label>
        <button className="primaryButton" type="submit">Simpan Perubahan</button>
      </form>
    </section>
  );
}
