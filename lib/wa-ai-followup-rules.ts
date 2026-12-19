/**
 * Aturan etika follow-up otomatis (logika murni): kapan boleh mengirim, kapan berhenti.
 * Prinsip: hubungi sedikit, di jam wajar, dan berhenti begitu pelanggan menolak.
 */

/** Jam wajar mengirim follow-up (WIB): 09.00 sampai sebelum 20.00. */
export const followUpWindow = { startHour: 9, endHour: 20 } as const;

/** Satu pelanggan paling banyak satu follow-up per jendela ini. */
export const followUpCooldownMs = 72 * 60 * 60 * 1000;

/** Maksimal follow-up yang dikirim per satu kali sapuan (menjaga nomor dari pola "blast"). */
export const maxFollowUpsPerSweep = 5;

export function wibHour(now: Date): number {
  return new Date(now.getTime() + 7 * 60 * 60 * 1000).getUTCHours();
}

export function isFollowUpQuietTime(now: Date): boolean {
  const hour = wibHour(now);
  return hour < followUpWindow.startHour || hour >= followUpWindow.endHour;
}

export type FollowUpRefusal = "OPT_OUT" | "DONE";

const optOutPatterns: RegExp[] = [
  /\b(stop|berhenti|unsubscribe)\b/,
  /\bjangan\s+(di)?(hubungi|chat|kirim|spam|ganggu|follow)/,
  /\b(gak|ga|nggak|ngga|tidak|ndak)\s+usah\s+(di)?(hubungi|chat|ditawari|follow|kirim)/,
  /\b(blok|block)\b/
];

const donePatterns: RegExp[] = [
  /\b(sudah|udah|dah|telah)\s+(beli|dapat|dapet|ketemu|ambil|booking|punya)\b/,
  /\b(tidak|gak|ga|nggak|ngga|ndak|batal)\s+jadi\b/,
  /\b(beli|cari)\s+di\s+(tempat|toko)\s+lain\b/,
  /\b(belum|tidak|gak|ga|nggak)\s+(butuh|perlu)\b/
];

/** Cari penolakan pada pesan pelanggan terakhir. OPT_OUT lebih kuat daripada DONE. */
export function detectFollowUpRefusal(texts: string[]): FollowUpRefusal | null {
  let done = false;
  for (const raw of texts) {
    const text = raw.toLowerCase();
    if (optOutPatterns.some((p) => p.test(text))) return "OPT_OUT";
    if (donePatterns.some((p) => p.test(text))) done = true;
  }
  return done ? "DONE" : null;
}
