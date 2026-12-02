import { ArrowLeft, Plus } from "lucide-react";
import Link from "next/link";
import { requireRole } from "@/lib/session";
import { supplierNameOptions } from "@/lib/supplier-data";
import { createPcBatchAction } from "../actions";

const ERRORS: Record<string, string> = {
  "invalid-input": "Data batch belum valid. Periksa supplier dan tanggal.",
  "tempo-sebelum-masuk": "Tanggal tempo tidak boleh sebelum tanggal masuk.",
  duplicate: "Nomor batch itu sudah dipakai. Ganti nomornya atau kosongkan agar dibuat otomatis."
};

export default async function NewPcBatchPage({ searchParams }: { searchParams?: { error?: string } }) {
  await requireRole(["admin", "teknisi"]);
  const supplierOptions = await supplierNameOptions().catch(() => [] as string[]);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

  return (
    <section className="pageStack narrowPage">
      <Link className="backLink" href="/batch-pc"><ArrowLeft size={16} /> Kembali ke Batch PC</Link>
      <div className="sectionTitle">
        <div>
          <p className="eyebrow">Tambah Batch PC</p>
          <h1>Input batch PC baru</h1>
        </div>
      </div>

      {searchParams?.error ? <div className="infoBox dangerInfo">{ERRORS[searchParams.error] ?? ERRORS["invalid-input"]}</div> : null}

      <form className="panel formGrid" action={createPcBatchAction}>
        <label>Nomor Batch (boleh dikosongkan)
          <input name="nomorBatch" placeholder="Otomatis: SUPPLIER-TAHUN-BULAN-TANGGAL" />
        </label>
        <label>Supplier<input name="supplier" list="supplierOptions" placeholder="Nama supplier PC" required /></label>
        <datalist id="supplierOptions">{supplierOptions.map((name) => <option key={name} value={name} />)}</datalist>
        <div className="numberGrid">
          <label>Tanggal Masuk<input name="tanggalMasuk" type="date" defaultValue={today} required /></label>
          <label>Tanggal Tempo<input name="tanggalTempo" type="date" defaultValue={today} required /></label>
        </div>
        <label>Status Pembayaran
          <select name="statusPembayaran" defaultValue="Belum jatuh tempo">
            <option>Belum jatuh tempo</option>
            <option>Mendekati tempo</option>
            <option>Butuh follow up</option>
            <option>Lunas</option>
          </select>
        </label>
        <label>Catatan<textarea name="catatan" placeholder="Isi kiriman, kesepakatan supplier, atau catatan lain." /></label>
        <button className="primaryButton" type="submit"><Plus size={17} /> Simpan Batch PC</button>
      </form>
    </section>
  );
}
