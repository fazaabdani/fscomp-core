import { getUnitsForLabel } from "@/lib/label-data";
import { PrintButton } from "./PrintButton";
import { UnitLabelCard } from "./UnitLabelCard";
import Link from "next/link";

export default async function LabelPage({ searchParams }: { searchParams?: { unit?: string; mode?: string } }) {
  const units = await getUnitsForLabel();
  if (units.length === 0) {
    return (
      <section className="pageStack">
        <div className="sectionTitle">
          <div>
            <p className="eyebrow">Label QR</p>
            <h1>Cetak label unit 7x5cm</h1>
          </div>
        </div>
        <div className="infoBox dangerInfo">Belum ada unit yang bisa dicetak labelnya, atau database sedang tidak bisa diakses. Coba muat ulang halaman ini sebentar lagi.</div>
      </section>
    );
  }
  const selectedId = searchParams?.unit ?? units[0].id;
  const mode = searchParams?.mode === "qc" ? "qc" : "simple";
  const selected = units.find((unit) => unit.id === selectedId) ?? units[0];

  return (
    <section className="pageStack">
      <div className="sectionTitle">
        <div>
          <p className="eyebrow">Label QR</p>
          <h1>Cetak label unit 7x5cm</h1>
        </div>
      </div>

      <div className={mode === "qc" ? "labelLayout labelPageQc" : "labelLayout labelPageSimple"}>
        <form className="panel">
          <div className="panelHeader">
            <div>
              <p className="eyebrow">Pilih unit</p>
              <h2>Preview label</h2>
            </div>
          </div>
          <select name="unit" defaultValue={selected.id}>
            {units.map((unit) => (
              <option value={unit.id} key={unit.id}>Unit {unit.nomorUnit} - {unit.model}</option>
            ))}
          </select>
          <label>
            Jenis label
            <select name="mode" defaultValue={mode}>
              <option value="simple">Label tempel ringkas</option>
              <option value="qc">Label hasil QC lengkap</option>
            </select>
          </label>
          <div className="buttonRow">
            <button className="secondaryButton" type="submit">Preview</button>
            <PrintButton />
          </div>
        </form>

        <div className="labelSheet">
          <UnitLabelCard unit={selected} mode={mode} />
        </div>
      </div>

      <section className="panel printHidden">
        <div className="panelHeader">
          <div>
            <p className="eyebrow">Cetak berikutnya</p>
            <h2>Pilih unit lain tanpa mencari ulang</h2>
          </div>
        </div>
        <div className="buttonRow">
          {units.filter((unit) => unit.id !== selected.id).slice(0, 10).map((unit) => (
            <Link className="secondaryButton compactButton" href={`/label?unit=${unit.id}&mode=${mode}`} key={unit.id}>
              Unit {unit.nomorUnit}
            </Link>
          ))}
          {units.length <= 1 ? <span className="bodyText">Belum ada unit lain.</span> : null}
        </div>
      </section>
    </section>
  );
}
