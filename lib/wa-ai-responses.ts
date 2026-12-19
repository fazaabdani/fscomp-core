import type { SaleLocation } from "@prisma/client";
import { storeHoursText } from "./wa-ai-policy";

export function waAiBridgeMessage(input: { locationQuestion?: boolean } = {}) {
  return [
    "Siap nggih, saya teruskan ke admin untuk cek stok fisik dan proses berikutnya agar tidak salah unit.",
    input.locationQuestion ? "" : null,
    input.locationQuestion ? "Sambil menunggu, Mas/Mbak mau ambil di toko Kajen atau Wiradesa?" : null
  ].filter(Boolean).join("\n");
}

/** Tambahan kalimat kalau pesan masuk saat toko tutup: jujur soal kapan admin bisa membalas. */
function closedNote(closed: boolean | undefined) {
  return closed
    ? `\n\nToko kami buka ${storeHoursText}. Admin akan membalas saat jam buka, atau bisa janjian dulu kalau mau datang di luar jam itu.`
    : "";
}

export function waAiBookingBridgeMessage(input: { closed?: boolean } = {}) {
  return (
    "Siap nggih, saya bantu teruskan ke admin untuk cek stok fisiknya. Untuk proses booking/pembayaran nanti admin yang bantu langsung agar lebih aman." +
    closedNote(input.closed)
  );
}

export function waAiOutsideHoursMessage() {
  return `Siap nggih Kak, saya bantu cekkan dari katalog dulu.\n\nToko kami buka ${storeHoursText}. Kalau mau datang di luar jam itu bisa janjian dulu dengan admin. Boleh tahu kebutuhannya buat apa dan kira-kira budgetnya berapa?`;
}

export function waAiCatalogErrorMessage() {
  return "Mohon maaf nggih, data katalog sedang belum bisa saya cek dengan aman. Saya teruskan ke admin supaya tidak salah info stok atau harga.";
}

export function waAiAdminRequiredMessage(input: { closed?: boolean } = {}) {
  return (
    "Siap nggih, untuk bagian ini saya teruskan ke admin agar dibantu langsung dan datanya aman." +
    closedNote(input.closed)
  );
}

export function waAiGeneralServiceBridgeMessage(input: { closed?: boolean } = {}) {
  if (input.closed) {
    return `Bisa kak, kami terima servis/reparasi laptop & PC. Toko kami buka ${storeHoursText}, admin akan bantu cek kondisi unit dan estimasi biayanya saat jam buka ya. Kalau mau datang di luar jam itu bisa janjian dulu. Sambil menunggu, boleh info tipe laptopnya dan keluhannya apa?`;
  }
  return "Bisa kak, kami terima servis/reparasi laptop & PC. Untuk cek kondisi unit dan estimasi biaya, admin kami bantu langsung ya, mohon ditunggu sebentar. Sambil menunggu, boleh info tipe laptopnya dan keluhannya apa?";
}

export function formatWaLocation(location: SaleLocation | string) {
  return location === "KAJEN" ? "Kajen" : "Wiradesa";
}

/** Dikirim saat balasan AI ditahan pemeriksa (harga/spek/janji tidak cocok dengan data): jangan menebak, serahkan ke admin. */
export function waAiVerifyFailedMessage(input: { closed?: boolean } = {}) {
  return "Siap nggih Kak, biar infonya tepat dan tidak keliru, saya minta admin yang lanjut bantu ya." + closedNote(input.closed);
}
