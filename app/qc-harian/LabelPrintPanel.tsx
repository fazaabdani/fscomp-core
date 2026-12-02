"use client";

import { Printer } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";

type Mode = "simple" | "qc";

/**
 * Pratinjau + tombol cetak label di halaman QC Harian, jadi tidak perlu pindah ke menu Label QR.
 * Saat cetak, salinan label dipasang langsung di <body> (portal) dan CSS cetak menyembunyikan
 * semua isi halaman lain (lihat .labelPrintPortal di globals.css), jadi yang keluar hanya labelnya.
 */
export function LabelPrintPanel({ simple, qc, unitNumber }: { simple: ReactNode; qc: ReactNode; unitNumber: string }) {
  const [mode, setMode] = useState<Mode>("simple");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    const clear = () => {
      delete document.body.dataset.printLabel;
    };
    window.addEventListener("afterprint", clear);
    return () => {
      window.removeEventListener("afterprint", clear);
      clear();
    };
  }, []);

  function printLabel() {
    document.body.dataset.printLabel = "1";
    window.print();
  }

  const card = mode === "qc" ? qc : simple;

  return (
    <section className="panel labelPrintPanel">
      <div className="panelHeader">
        <div>
          <p className="eyebrow">Label QR</p>
          <h2>Cetak label Unit {unitNumber}</h2>
        </div>
      </div>
      <div className="labelPrintControls">
        <label>
          Jenis label
          <select value={mode} onChange={(event) => setMode(event.target.value as Mode)}>
            <option value="simple">Label tempel ringkas (7x5 cm)</option>
            <option value="qc">Label hasil QC lengkap (10x7 cm)</option>
          </select>
        </label>
        <button className="primaryButton" type="button" onClick={printLabel}>
          <Printer size={16} /> Cetak Label
        </button>
      </div>
      <small className="formHint">Label memakai hasil QC harian terakhir. Simpan QC dulu, lalu cetak supaya angkanya terbaru.</small>
      <div className="labelSheet labelPrintPreview">{card}</div>
      {mounted ? createPortal(<div className="labelSheet labelPrintPortal">{card}</div>, document.body) : null}
    </section>
  );
}
