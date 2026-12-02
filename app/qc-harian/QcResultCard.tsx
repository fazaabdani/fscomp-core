import { Bluetooth, Camera, Check, Footprints, Keyboard, Lightbulb, Monitor, Mic, MousePointer2, Touchpad, TriangleAlert, Usb, Volume2, Wifi, X } from "lucide-react";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";

type Tone = "ok" | "warn" | "bad";

export type QcResult = {
  id: string;
  unitId: string;
  tanggal: string;
  checker: string;
  ssdHealth: number;
  batteryHealth: number;
  screenCondition: string;
  windowsVersion: string;
  driverStatus: string;
  clockStatus: string;
  appStatus: string;
  officeStatus: string;
  partitionCount: number;
  masihLolos: string;
  catatan: string;
  paintCondition: string;
  checks: {
    keyboard: boolean;
    wifi: boolean;
    usb: boolean;
    camera: boolean;
    touchpad: boolean;
    trackpoint: boolean;
    bluetooth: boolean;
    speaker: boolean;
    mic: boolean;
    karetBawah: boolean;
    keyboardBacklight: boolean;
    bodyBroken: boolean;
  };
  unit: { id: string; nomorUnit: string; model: string };
};

function tileTone(ok: boolean): Tone {
  return ok ? "ok" : "bad";
}

function statusTone(masihLolos: string): "green" | "yellow" | "red" {
  if (masihLolos === "LOLOS") return "green";
  if (masihLolos.includes("RETUR")) return "red";
  return "yellow";
}

/** Hasil QC harian sebagai deretan ikon bercentang (hijau = OK, merah = bermasalah), teks hanya untuk yang perlu perhatian. */
export function QcResultCard({ qc }: { qc: QcResult }) {
  const screenTone: Tone = qc.screenCondition === "Normal" ? "ok" : qc.screenCondition === "White spot" ? "warn" : "bad";
  const tiles: { label: string; Icon: LucideIcon; tone: Tone; hint: string }[] = [
    { label: "Layar", Icon: Monitor, tone: screenTone, hint: qc.screenCondition },
    { label: "Keyboard", Icon: Keyboard, tone: tileTone(qc.checks.keyboard), hint: qc.checks.keyboard ? "OK" : "Bermasalah" },
    { label: "WiFi", Icon: Wifi, tone: tileTone(qc.checks.wifi), hint: qc.checks.wifi ? "OK" : "Bermasalah" },
    { label: "USB", Icon: Usb, tone: tileTone(qc.checks.usb), hint: qc.checks.usb ? "OK" : "Bermasalah" },
    { label: "Kamera", Icon: Camera, tone: tileTone(qc.checks.camera), hint: qc.checks.camera ? "OK" : "Bermasalah" },
    { label: "Touchpad", Icon: Touchpad, tone: tileTone(qc.checks.touchpad), hint: qc.checks.touchpad ? "OK" : "Bermasalah" },
    { label: "Trackpoint", Icon: MousePointer2, tone: tileTone(qc.checks.trackpoint), hint: qc.checks.trackpoint ? "OK" : "Perlu cek" },
    { label: "Bluetooth", Icon: Bluetooth, tone: tileTone(qc.checks.bluetooth), hint: qc.checks.bluetooth ? "OK" : "Bermasalah" },
    { label: "Speaker", Icon: Volume2, tone: tileTone(qc.checks.speaker), hint: qc.checks.speaker ? "OK" : "Bermasalah" },
    { label: "Mic", Icon: Mic, tone: tileTone(qc.checks.mic), hint: qc.checks.mic ? "OK" : "Bermasalah" },
    { label: "Karet", Icon: Footprints, tone: tileTone(qc.checks.karetBawah), hint: qc.checks.karetBawah ? "Karet bawah lengkap" : "Karet bawah tidak lengkap" },
    ...(qc.checks.keyboardBacklight ? [{ label: "Backlight", Icon: Lightbulb, tone: "ok" as Tone, hint: "Keyboard backlight ada" }] : [])
  ];

  // Hanya yang menyimpang yang ditulis, supaya kartu tidak penuh kalimat.
  const issues: string[] = [];
  if (qc.checks.bodyBroken) issues.push("Body broken");
  if (qc.paintCondition && qc.paintCondition !== "Normal") issues.push(`Cat: ${qc.paintCondition}`);
  if (qc.driverStatus !== "OK") issues.push(`Driver ${qc.driverStatus.toLowerCase()}`);
  if (qc.clockStatus !== "Sesuai" && qc.clockStatus !== "OK") issues.push(`Jam ${qc.clockStatus.toLowerCase()}`);
  if (qc.appStatus !== "Lengkap" && qc.appStatus !== "OK") issues.push(`Aplikasi ${qc.appStatus.toLowerCase()}`);
  if (qc.officeStatus !== "Original / resmi") issues.push(`Office: ${qc.officeStatus}`);
  if (qc.partitionCount !== 2) issues.push(`${qc.partitionCount} partisi`);

  return (
    <Link className="note linkNote qcResultCard" href={`/unit/${qc.unitId}`}>
      <div className="qcResultHead">
        <strong>Unit {qc.unit.nomorUnit}</strong>
        <span className={`statusPill ${statusTone(qc.masihLolos)}`}>{qc.masihLolos}</span>
      </div>
      <small>{qc.unit.model}</small>
      <div className="qcIconGrid" aria-label="Hasil cek per komponen">
        {tiles.map(({ label, Icon, tone, hint }) => (
          <span className={`qcIcon ${tone}`} title={`${label}: ${hint}`} key={label}>
            <Icon size={18} />
            <em>{label}</em>
            <i className="qcIconMark" aria-label={tone === "bad" ? "Bermasalah" : tone === "warn" ? "Perhatian" : "OK"}>
              {tone === "ok" ? <Check size={10} strokeWidth={3.5} /> : tone === "warn" ? <TriangleAlert size={10} strokeWidth={3} /> : <X size={10} strokeWidth={3.5} />}
            </i>
          </span>
        ))}
      </div>
      <div className="miniMetrics">
        <span>SSD {qc.ssdHealth}%</span>
        <span>Battery {qc.batteryHealth}%</span>
        <span>{qc.windowsVersion}</span>
      </div>
      {issues.length > 0 ? (
        <div className="qcIssueChips">
          {issues.map((issue) => <span key={issue}>{issue}</span>)}
        </div>
      ) : null}
      {qc.catatan ? <p className="qcResultNote">{qc.catatan}</p> : null}
      <small>{qc.tanggal} oleh {qc.checker}</small>
    </Link>
  );
}
