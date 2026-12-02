import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { displayUnitNumber } from "./unit-number";

function qcResultFromBoolean(ok: boolean) {
  return ok ? "OK" : "FAIL";
}

function qcResultFromNote(ok: boolean) {
  return ok ? "OK" : "Tidak ada";
}

function qcResultFromText(value: string, okValue: string) {
  if (value === okValue) return "OK";
  return value || "-";
}

function problemFromBoolean(ok: boolean, problem: string) {
  return ok ? "OK" : problem;
}

const labelInclude = {
  qcAwal: { include: { checker: true } },
  qcHarian: {
    orderBy: { tanggal: "desc" },
    take: 1,
    include: { checker: true }
  }
} satisfies Prisma.UnitInclude;

type LabelDbUnit = Prisma.UnitGetPayload<{ include: typeof labelInclude }>;

function toLabelUnit(unit: LabelDbUnit) {
  const latestDaily = unit.qcHarian[0];
  const ssdHealth = latestDaily?.ssdHealth ?? unit.ssdHealth ?? 0;
  const batteryHealth = latestDaily?.batteryHealth ?? unit.batteryHealth ?? 0;
  const statusObservasi = unit.statusObservasi.replaceAll("_", " ");
  const adminUnitNote = unit.entryNotes?.trim() ?? "";
  const latestProblemNote = latestDaily?.catatan || latestDaily?.kondisiHariIni || "";
  const candidateReturNote = statusObservasi === "RETUR DISTRIBUTOR"
    ? adminUnitNote || latestProblemNote
    : statusObservasi === "CANDIDATE RETUR"
    ? latestProblemNote || adminUnitNote
    : "";
  const dailyHardware = latestDaily
    ? {
        Layar: qcResultFromText(latestDaily.screenCondition, "Normal"),
        Keyboard: qcResultFromBoolean(latestDaily.keyboard),
        ...(latestDaily.keyboardBacklight ? { Backlight: "OK" } : {}),
        USB: problemFromBoolean(latestDaily.usb, "Problem"),
        Kamera: problemFromBoolean(latestDaily.camera, "Problem"),
        Touchpad: problemFromBoolean(latestDaily.touchpad, "Problem"),
        Trackpoint: qcResultFromNote(latestDaily.trackpoint),
        Bluetooth: qcResultFromNote(latestDaily.bluetooth),
        Speaker: problemFromBoolean(latestDaily.speaker, "Problem"),
        Mic: problemFromBoolean(latestDaily.mic, "Problem"),
        "Body Broken": latestDaily.bodyBroken ? "Ya" : "OK",
        "Karet Bawah": latestDaily.karetBawah ? "OK" : "Tidak lengkap",
        Battery: `${batteryHealth}%`,
        SSD: `${ssdHealth}%`
      }
    : {};
  const dailySoftware = latestDaily
    ? {
        Windows: latestDaily.windowsVersion,
        Driver: qcResultFromText(latestDaily.driverStatus, "OK"),
        Jam: qcResultFromText(latestDaily.clockStatus, "Sesuai"),
        Aplikasi: qcResultFromText(latestDaily.appStatus, "Lengkap"),
        Partisi: latestDaily.partitionCount === 2 ? "OK" : `${latestDaily.partitionCount} partisi`
      }
    : {};

  return {
    id: unit.id,
    nomorUnit: displayUnitNumber(unit.nomorUnit),
    model: unit.model,
    processor: unit.processor,
    ram: unit.ram,
    ssd: unit.ssd,
    ssdHealth,
    batteryHealth,
    hargaJualRekomendasi: unit.hargaJualRekomendasi,
    statusObservasi,
    candidateReturNote: statusObservasi === "RETUR DISTRIBUTOR" && candidateReturNote
      ? `Problem distributor: ${candidateReturNote}`
      : candidateReturNote,
    qcAwal: {
      tanggal: latestDaily?.tanggal.toISOString().slice(0, 10) ?? unit.qcAwal?.tanggal.toISOString().slice(0, 10) ?? "-",
      checker: latestDaily?.checker.name ?? unit.qcAwal?.checker.name ?? "-",
      hardware: latestDaily
        ? dailyHardware
        : unit.qcAwal
        ? {
            Body: unit.qcAwal.body,
            "Body Broken": unit.qcAwal.bodyBroken,
            "Karet Bawah": unit.qcAwal.karetBawah,
            Repaint: unit.qcAwal.repaint,
            Layar: unit.qcAwal.layar,
            Touchscreen: unit.qcAwal.touchscreen,
            Keyboard: unit.qcAwal.keyboard,
            Touchpad: unit.qcAwal.touchpad,
            Trackpoint: unit.qcAwal.trackpoint,
            USB: unit.qcAwal.usb,
            Kamera: unit.qcAwal.kamera,
            Speaker: unit.qcAwal.speaker,
            Mic: unit.qcAwal.mic,
            Battery: batteryHealth > 0 ? `${batteryHealth}%` : unit.qcAwal.battery,
            SSD: ssdHealth > 0 ? `${ssdHealth}%` : unit.qcAwal.ssd
          }
        : {},
      software: latestDaily
        ? dailySoftware
        : unit.qcAwal
        ? {
            OS: unit.qcAwal.osInstalled,
            Windows: unit.qcAwal.windowsVersion,
            "Update OS": unit.qcAwal.updateOs,
            Driver: unit.qcAwal.driver,
            "Security Patch": unit.qcAwal.securityPatch,
            Aplikasi: unit.qcAwal.aplikasiDefault
          }
        : {}
    }
  };
}

export type LabelUnit = ReturnType<typeof toLabelUnit>;

export async function getUnitsForLabel() {
  try {
    const dbUnits = await prisma.unit.findMany({
      include: labelInclude,
      orderBy: { createdAt: "desc" }
    });
    return dbUnits.map(toLabelUnit);
  } catch {
    return [];
  }
}

/** Satu unit saja (untuk cetak label langsung dari halaman QC Harian), tanpa memuat seluruh daftar unit. */
export async function getUnitLabel(unitId: string): Promise<LabelUnit | null> {
  try {
    const unit = await prisma.unit.findUnique({ where: { id: unitId }, include: labelInclude });
    return unit ? toLabelUnit(unit) : null;
  } catch {
    return null;
  }
}
