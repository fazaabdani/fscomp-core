import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

const tempDir = await mkdtemp(join(tmpdir(), "fscomp-wa-ai-"));

function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: process.cwd(),
    stdio: "inherit"
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run(process.execPath, [
  "node_modules/typescript/bin/tsc",
  "lib/wa-ai-policy.ts",
  "--target",
  "ES2022",
  "--module",
  "NodeNext",
  "--moduleResolution",
  "NodeNext",
  "--skipLibCheck",
  "--strict",
  "--outDir",
  tempDir
]);

const policyModule = await import(pathToFileURL(join(tempDir, "wa-ai-policy.js")).href);
const {
  decideWaAiPolicy,
  inferWaAiIntent,
  isWithinOperationalHours,
  defaultStoreOperationalHours,
  detectWaGreetingCorrection,
  detectWaAiTopic,
  resolveWaAiTopic,
  handoverSendsBridgeMessage,
  replyDelayMs,
  collectPendingInbound
} = policyModule;

const baseInput = {
  customerPolicy: "AUTO_SAFE",
  status: "OPEN",
  leadScore: "COLD",
  riskLevel: "SAFE",
  intent: "CATALOG",
  aiTakeoverAllowed: true,
  now: new Date("2026-06-23T03:00:00.000Z"),
  settings: {
    operationalHours: defaultStoreOperationalHours
  }
};

test("safe catalog can auto reply", () => {
  const decision = decideWaAiPolicy(baseInput);
  assert.equal(decision.action, "AUTO_REPLY");
  assert.equal(decision.allowSafeCatalog, true);
  assert.equal(decision.notifyAdmin, false);
});

test("hot lead bridges and waits for admin", () => {
  const decision = decideWaAiPolicy({
    ...baseInput,
    leadScore: "HOT",
    intent: "HOT_LEAD"
  });
  assert.equal(decision.action, "BRIDGE_AND_HANDOVER");
  assert.equal(decision.nextStatus, "WAITING_ADMIN");
  assert.equal(decision.notifyAdmin, true);
});

test("risk intent hands over to admin", () => {
  const decision = decideWaAiPolicy({
    ...baseInput,
    intent: "COMPLAINT",
    riskLevel: "RISK"
  });
  assert.equal(decision.action, "HANDOVER_ADMIN");
  assert.equal(decision.nextStatus, "WAITING_ADMIN");
  assert.equal(decision.notifyAdmin, true);
});

test("admin only customer cannot get auto reply", () => {
  const decision = decideWaAiPolicy({
    ...baseInput,
    customerPolicy: "ADMIN_ONLY"
  });
  assert.equal(decision.action, "HANDOVER_ADMIN");
  assert.equal(decision.allowSafeCatalog, false);
});

test("blocked customer blocks AI", () => {
  const decision = decideWaAiPolicy({
    ...baseInput,
    customerPolicy: "BLOCKED_AI"
  });
  assert.equal(decision.action, "BLOCK_AI");
  assert.equal(decision.notifyAdmin, false);
});

test("admin response blocks AI unless takeover allowed", () => {
  const decision = decideWaAiPolicy({
    ...baseInput,
    lastAdminResponseAt: new Date("2026-06-23T02:00:00.000Z"),
    aiTakeoverAllowed: false
  });
  assert.equal(decision.action, "HANDOVER_ADMIN");
  assert.equal(decision.reason, "admin_already_responded");
});

test("outside hours are detected", () => {
  assert.equal(isWithinOperationalHours(new Date("2026-06-22T16:30:00.000Z"), defaultStoreOperationalHours), false);
});

test("intent inference detects payment and complaint safely", () => {
  assert.equal(inferWaAiIntent("mau transfer DP booking"), "PAYMENT");
  assert.equal(inferWaAiIntent("laptop rusak dan saya komplain"), "COMPLAINT");
});

test("plain service question is general service, not warranty claim", () => {
  assert.equal(inferWaAiIntent("mau tanya servis ganti keyboard berapa ya"), "GENERAL_SERVICE");
  assert.equal(inferWaAiIntent("mau klaim garansi laptop saya"), "WARRANTY");
});

test("general service inquiry auto replies but still notifies admin", () => {
  const decision = decideWaAiPolicy({
    ...baseInput,
    intent: "GENERAL_SERVICE"
  });
  assert.equal(decision.action, "AUTO_REPLY");
  assert.equal(decision.notifyAdmin, true);
  assert.equal(decision.allowSafeCatalog, false);
  assert.equal(decision.nextStatus, "OPEN");
  assert.equal(decision.reason, "general_service_inquiry");
});

test("general service inquiry does not lock the conversation to admin for later messages", () => {
  const decision = decideWaAiPolicy({
    ...baseInput,
    status: "OPEN",
    intent: "GENERAL_SERVICE"
  });
  const followUp = decideWaAiPolicy({
    ...baseInput,
    status: decision.nextStatus,
    intent: "CATALOG"
  });
  assert.equal(followUp.action, "AUTO_REPLY");
  assert.equal(followUp.allowSafeCatalog, true);
});

test("unrecognized message auto replies instead of getting stuck on admin", () => {
  const decision = decideWaAiPolicy({
    ...baseInput,
    intent: "UNKNOWN"
  });
  assert.equal(decision.action, "AUTO_REPLY");
  assert.equal(decision.allowSafeCatalog, true);
  assert.equal(decision.nextStatus, "OPEN");
  assert.equal(decision.notifyAdmin, false);
});

test("greeting/address/hours also get a real catalog-grounded reply, not silence", () => {
  for (const intent of ["GREETING", "ADDRESS", "HOURS"]) {
    const decision = decideWaAiPolicy({ ...baseInput, intent });
    assert.equal(decision.action, "AUTO_REPLY", `${intent} should auto reply`);
    assert.equal(decision.allowSafeCatalog, true, `${intent} should allow safe catalog`);
  }
});

test("generic problem symptoms are troubleshooting, not an immediate complaint handover", () => {
  assert.equal(inferWaAiIntent("laptop saya kadang mati sendiri kenapa ya"), "TROUBLESHOOTING");
  assert.equal(inferWaAiIntent("kok laptopnya lemot terus"), "TROUBLESHOOTING");
  assert.equal(inferWaAiIntent("layarnya suka nge-hang"), "TROUBLESHOOTING");
});

test("explicit complaint wording still goes straight to admin", () => {
  assert.equal(inferWaAiIntent("saya mau komplain nih"), "COMPLAINT");
  assert.equal(inferWaAiIntent("ini keluhan saya soal unitnya"), "COMPLAINT");
});

test("troubleshooting inquiry gets a real AI answer and does not lock the conversation", () => {
  const decision = decideWaAiPolicy({
    ...baseInput,
    intent: "TROUBLESHOOTING"
  });
  assert.equal(decision.action, "AUTO_REPLY");
  assert.equal(decision.allowSafeCatalog, true);
  assert.equal(decision.notifyAdmin, true);
  assert.equal(decision.nextStatus, "OPEN");
  assert.equal(decision.reason, "troubleshooting_inquiry");
});

test("greeting correction only fires on an explicit 'bukan mas/mbak' pattern", () => {
  assert.equal(detectWaGreetingCorrection("Saya Mba Mba bukan Mas"), "Mbak");
  assert.equal(detectWaGreetingCorrection("saya mas nya bukan mbak"), "Mas");
  assert.equal(detectWaGreetingCorrection("adik saya cowok kok"), null);
  assert.equal(detectWaGreetingCorrection("oke siap kak"), null);
});

test("kata biasa tidak lagi salah terbaca (batas kata)", () => {
  assert.notEqual(inferWaAiIntent("budget saya kurang lebih 5 juta"), "NEGOTIATION");
  assert.notEqual(inferWaAiIntent("bisa kurang lebih 4 jt ga"), "NEGOTIATION");
  assert.notEqual(inferWaAiIntent("laptop buat internetan aja"), "NEGOTIATION");
  assert.notEqual(inferWaAiIntent("boleh minta specs nya kak"), "ADMIN_REQUEST");
  assert.notEqual(inferWaAiIntent("ada pilihan lagi?"), "TROUBLESHOOTING");
  assert.notEqual(inferWaAiIntent("bisa update otomatis ga"), "TROUBLESHOOTING");
});

test("nego sungguhan tetap terbaca nego", () => {
  assert.equal(inferWaAiIntent("bisa nego dikit kak?"), "NEGOTIATION");
  assert.equal(inferWaAiIntent("harga net berapa"), "NEGOTIATION");
});

test("tanya garansi sebelum beli dijawab bot, klaim garansi ke admin", () => {
  assert.equal(inferWaAiIntent("garansinya berapa lama kak"), "WARRANTY_INFO");
  assert.equal(inferWaAiIntent("ada garansi ga?"), "WARRANTY_INFO");
  assert.equal(inferWaAiIntent("mau klaim garansi laptop saya"), "WARRANTY");
  assert.equal(inferWaAiIntent("garansi laptop yang kemarin saya beli, layarnya mati"), "WARRANTY");
});

test("tanya cara bayar dijawab bot, mau bayar/booking ke admin", () => {
  assert.equal(inferWaAiIntent("bisa transfer ga kak"), "PAYMENT_INFO");
  assert.equal(inferWaAiIntent("bisa cod atau cicil?"), "PAYMENT_INFO");
  assert.equal(inferWaAiIntent("minta nomor rekening ya"), "PAYMENT");
  assert.equal(inferWaAiIntent("saya sudah transfer kak"), "PAYMENT");
  assert.equal(inferWaAiIntent("mau booking yang ini"), "PAYMENT");
});

test("tanya garansi dan cara bayar tidak mengunci percakapan ke admin", () => {
  for (const intent of ["WARRANTY_INFO", "PAYMENT_INFO"]) {
    const decision = decideWaAiPolicy({ ...baseInput, intent });
    assert.equal(decision.action, "AUTO_REPLY", `${intent} harus dijawab bot`);
    assert.equal(decision.allowSafeCatalog, true);
    assert.equal(decision.nextStatus, "OPEN");
  }
});

test("jam buka: Senin-Sabtu 09.00-17.00, Ahad libur", () => {
  const wib = (iso) => new Date(`${iso}+07:00`);
  assert.equal(isWithinOperationalHours(wib("2026-12-21T10:00:00"), defaultStoreOperationalHours), true); // Senin
  assert.equal(isWithinOperationalHours(wib("2026-12-26T16:30:00"), defaultStoreOperationalHours), true); // Sabtu
  assert.equal(isWithinOperationalHours(wib("2026-12-21T08:30:00"), defaultStoreOperationalHours), false);
  assert.equal(isWithinOperationalHours(wib("2026-12-21T17:30:00"), defaultStoreOperationalHours), false);
  assert.equal(isWithinOperationalHours(wib("2026-12-20T10:00:00"), defaultStoreOperationalHours), false); // Ahad
});

test("pesan jembatan ke admin hanya dikirim sekali", () => {
  assert.equal(handoverSendsBridgeMessage("admin_required_intent"), true);
  assert.equal(handoverSendsBridgeMessage("risk_detected"), true);
  assert.equal(handoverSendsBridgeMessage("conversation_waiting_admin"), false);
  assert.equal(handoverSendsBridgeMessage("admin_already_responded"), false);
  assert.equal(handoverSendsBridgeMessage("customer_policy_admin_only"), false);
  assert.equal(handoverSendsBridgeMessage("customer_policy_blocked"), false);
});

test("topik: servis, beli, rakit, dan campuran terpilah", () => {
  assert.equal(detectWaAiTopic("mau tanya servis ganti keyboard berapa ya"), "SERVIS");
  assert.equal(detectWaAiTopic("laptop saya kadang mati sendiri"), "SERVIS");
  assert.equal(detectWaAiTopic("bisa install ulang windows?"), "SERVIS");
  assert.equal(detectWaAiTopic("cari laptop 4 jutaan buat kuliah"), "BELI");
  assert.equal(detectWaAiTopic("ada stok thinkpad?"), "BELI");
  assert.equal(detectWaAiTopic("mau rakit pc gaming 10 juta"), "RAKIT");
  assert.equal(detectWaAiTopic("laptop lama rusak, mau beli yang baru budget 5 juta"), "BELUM_JELAS");
  assert.equal(detectWaAiTopic("halo kak"), null);
  assert.equal(detectWaAiTopic("berapa biayanya?"), null);
});

test("topik lengket: pesan lanjutan tanpa kata kunci mengikuti topik sebelumnya", () => {
  assert.equal(resolveWaAiTopic("berapa biayanya?", "SERVIS"), "SERVIS");
  assert.equal(resolveWaAiTopic("tipe lenovo ideapad, layarnya pecah", "SERVIS"), "SERVIS");
  assert.equal(resolveWaAiTopic("halo kak", null), "BELUM_JELAS");
  // pelanggan pindah topik di tengah jalan
  assert.equal(resolveWaAiTopic("oke, sekalian ada stok laptop 5 jutaan?", "SERVIS"), "BELI");
});

test("jeda balasan: pertanyaan utuh lebih cepat, potongan pendek lebih lama, 0 = langsung", () => {
  assert.equal(replyDelayMs("ada laptop buat kuliah budget 4 jutaan?", 15), 9000);
  assert.equal(replyDelayMs("halo kak", 15), 22500);
  assert.equal(replyDelayMs("ada laptop murah ga", 15), 15000);
  assert.equal(replyDelayMs("halo kak", 0), 0);
  assert.equal(replyDelayMs("halo", 999), 90000); // batas atas 60 dtk x 1,5
  assert.equal(replyDelayMs("halo", Number.NaN), 22500); // nilai rusak -> default 15 dtk
});

test("gelembung belum dijawab: semua INBOUND sejak pesan keluar terakhir, terlama dulu", () => {
  const newestFirst = [
    { direction: "INBOUND", body: "budget 4 jt an" },
    { direction: "INBOUND", body: "buat kuliah" },
    { direction: "INBOUND", body: "ada laptop?" },
    { direction: "AI_OUTBOUND", body: "Halo kak" },
    { direction: "INBOUND", body: "halo" }
  ];
  assert.deepEqual(collectPendingInbound(newestFirst), ["ada laptop?", "buat kuliah", "budget 4 jt an"]);
});

test("admin sudah membalas setelah pelanggan menulis: tidak ada yang perlu dijawab bot", () => {
  assert.deepEqual(
    collectPendingInbound([
      { direction: "ADMIN_OUTBOUND", body: "Siap kak, ada" },
      { direction: "INBOUND", body: "ada laptop?" }
    ]),
    []
  );
  assert.deepEqual(collectPendingInbound([]), []);
});

await rm(tempDir, { recursive: true, force: true });
