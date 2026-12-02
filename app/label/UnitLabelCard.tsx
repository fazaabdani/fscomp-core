import { QRCodeSVG } from "qrcode.react";
import { formatRupiah } from "@/lib/api";
import { statusTone } from "@/lib/constants";
import type { LabelUnit } from "@/lib/label-data";

export type LabelMode = "simple" | "qc";

function healthValue(value: unknown) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) && numberValue > 0 ? `${numberValue}%` : "-";
}

/** Satu label unit (ringkas atau hasil QC lengkap). Dipakai /label dan panel cetak di QC Harian supaya tampilannya selalu sama. */
export function UnitLabelCard({ unit, mode }: { unit: LabelUnit; mode: LabelMode }) {
  const detailUrl = `https://core.fscomp.id/unit/${unit.id}`;
  const qcItemMap = new Map<string, string | number>(
    [
      ...Object.entries(unit.qcAwal.hardware ?? {}),
      ...Object.entries(unit.qcAwal.software ?? {})
    ].filter(([key]) => key !== "Office") as [string, string | number][]
  );
  qcItemMap.set("SSD", healthValue(unit.ssdHealth ?? qcItemMap.get("SSD")));
  qcItemMap.set("Battery", healthValue(unit.batteryHealth ?? qcItemMap.get("Battery")));
  qcItemMap.delete("Office");
  const qcItems = Array.from(qcItemMap.entries());

  return (
    <article className={mode === "qc" ? "unitLabel qcCompleteLabel" : "unitLabel"}>
      <div className="labelTop">
        <div className="labelTitleBlock">
          <span className="labelBrand">FS Comp</span>
          <h2>{mode === "qc" ? `QC Unit ${unit.nomorUnit}` : `Unit ${unit.nomorUnit}`}</h2>
        </div>
        <QRCodeSVG value={detailUrl} size={mode === "qc" ? 68 : 62} fgColor="#0f2f6b" />
      </div>
      <div className="labelBody">
        <strong>{unit.model}</strong>
        <span>{unit.processor}</span>
        <span>{unit.ram} / {unit.ssd}</span>
        <b>{formatRupiah(unit.hargaJualRekomendasi)}</b>
        {unit.candidateReturNote ? <small className="labelProblemNote">{unit.candidateReturNote}</small> : null}
        {mode === "qc" ? (
          <div className="qcMiniGrid">
            {qcItems.slice(0, 18).map(([key, value]) => (
              <span key={key}><em>{key}</em><strong>{value}</strong></span>
            ))}
          </div>
        ) : null}
      </div>
      <div className="labelFooter">
        <span className={`statusPill ${statusTone[unit.statusObservasi as keyof typeof statusTone] ?? "yellow"}`}>{unit.statusObservasi}</span>
        {unit.statusObservasi === "RETUR DISTRIBUTOR" ? <span className="statusPill red">JANGAN DIJUAL</span> : null}
        <span className="labelQcInfo">QC {unit.qcAwal.tanggal} / {unit.qcAwal.checker}</span>
      </div>
    </article>
  );
}
