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
  "lib/wa-ai-profile.ts",
  "lib/wa-ai-knowledge.ts",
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
const profileModule = await import(pathToFileURL(join(tempDir, "wa-ai-profile.js")).href);
const knowledgeModule = await import(pathToFileURL(join(tempDir, "wa-ai-knowledge.js")).href);
const {
  parseTriggers,
  isKnowledgeActive,
  knowledgeValidity,
  selectKnowledgeForPrompt,
  normalizeQuestionKey,
  sanitizeUnansweredQuestion,
  questionSimilarity,
  findSimilarQuestionKey,
  knowledgeCategoryLabel
} = knowledgeModule;
const {
  extractBudget,
  extractProfileSignals,
  mergeProfile,
  addOfferedUnits,
  parseProfile,
  profileSummaryLine,
  describeProfileForAi,
  detectLeadSource,
  parseLeadSourceRules,
  sanitizeUnderstanding,
  combineUnderstanding,
  moodGuidance
} = profileModule;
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
  collectPendingInbound,
  isAdminRequiredIntent,
  allWaAiIntents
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

test("budget: berbagai cara orang menulis", () => {
  assert.deepEqual(extractBudget("budget 4 jt an"), { max: 4_000_000 });
  assert.deepEqual(extractBudget("sekitar 4,5 juta"), { max: 4_500_000 });
  assert.deepEqual(extractBudget("4jutaan"), { max: 4_000_000 });
  assert.deepEqual(extractBudget("3-4 juta"), { min: 3_000_000, max: 4_000_000 });
  assert.deepEqual(extractBudget("3 jt sampai 5 jt"), { min: 3_000_000, max: 5_000_000 });
  assert.deepEqual(extractBudget("maksimal 5 juta ya"), { max: 5_000_000 });
  assert.deepEqual(extractBudget("di atas 6 juta"), { min: 6_000_000 });
  assert.deepEqual(extractBudget("Rp 4.500.000"), { max: 4_500_000 });
  assert.deepEqual(extractBudget("900rb aja"), { max: 900_000 });
});

test("budget: angka yang bukan uang tidak terbaca", () => {
  assert.equal(extractBudget("ram 8 gb ssd 256 gb"), null);
  assert.equal(extractBudget("layar 14 inch"), null);
  assert.equal(extractBudget("tahun 2024 ada?"), null);
  assert.equal(extractBudget("halo kak"), null);
});

test("sinyal kebutuhan dari chat", () => {
  const s = extractProfileSignals("cari laptop buat kuliah, layar 14 inch, budget 4 jt, yang asus atau lenovo ya");
  assert.equal(s.budgetMax, 4_000_000);
  assert.deepEqual(s.usage, ["kuliah"]);
  assert.deepEqual(s.brands, ["Asus", "Lenovo"]);
  assert.equal(s.screen, "14");
  assert.deepEqual(extractProfileSignals("hp saya rusak").brands, undefined); // "hp" = handphone, bukan merek
  assert.deepEqual(extractProfileSignals("laptop hp pavilion ada?").brands, ["HP"]);
  assert.deepEqual(extractProfileSignals("kok mahal banget, takut second").objections, ["harga", "ragu kondisi"]);
  assert.equal(extractProfileSignals("Saya tertarik dengan Unit 29-B5 - ASUS Vivobook.").interestUnit, "29-B5");
  assert.deepEqual(extractProfileSignals("halo kak"), {});
});

test("profil: budget baru menggantikan, daftar bertambah tanpa duplikat, ditandai berubah", () => {
  const now = new Date("2026-12-19T03:00:00Z");
  let p = mergeProfile({}, extractProfileSignals("buat kuliah budget 4 jt"), now);
  assert.equal(p.budgetMax, 4_000_000);
  p = mergeProfile(p, extractProfileSignals("naik dikit deh 5 juta, buat kuliah dan gaming"), now);
  assert.equal(p.budgetMax, 5_000_000);
  assert.deepEqual(p.usage, ["kuliah", "gaming"]);
  const same = mergeProfile(p, extractProfileSignals("oke kak"), new Date("2026-12-20T03:00:00Z"));
  assert.equal(same.updatedAt, p.updatedAt, "tanpa perubahan, updatedAt tidak bergeser");
});

test("profil: unit yang sudah ditawarkan dibatasi dan tidak dobel", () => {
  const now = new Date("2026-12-19T03:00:00Z");
  let p = addOfferedUnits({}, ["a", "b"], now);
  p = addOfferedUnits(p, ["b", "c"], now);
  assert.deepEqual(p.offeredUnitIds, ["a", "b", "c"]);
  const many = addOfferedUnits({}, Array.from({ length: 20 }, (_, i) => `u${i}`), now);
  assert.equal(many.offeredUnitIds.length, 12);
  assert.deepEqual(parseProfile("bukan objek"), {});
  assert.equal(parseProfile({ budgetMax: "x" }).budgetMax, undefined);
});

test("profil untuk AI: yang diketahui jangan ditanya ulang, yang belum cukup satu pertanyaan", () => {
  const text = describeProfileForAi({ budgetMax: 4_000_000 });
  assert.match(text, /budget maksimal Rp4 jt/);
  assert.match(text, /BELUM DIKETAHUI: pemakaian utama/);
  assert.match(text, /Pelanggan baru/);
  const full = describeProfileForAi({ budgetMax: 4_000_000, usage: ["kuliah"] }, { returningCustomer: { purchases: 2 } });
  assert.match(full, /Pelanggan lama: sudah 2x/);
  assert.match(full, /langsung tawarkan pilihan/);
  assert.equal(profileSummaryLine({ budgetMax: 4_000_000, usage: ["kuliah"], screen: "14" }), "budget maksimal Rp4 jt · kuliah · 14 inch");
});

test("asal chat: tautan katalog, iklan Meta, muatan iklan, dan tidak dikenal", () => {
  const katalog = "Assalamu'alaikum FS Comp.\nSaya tertarik dengan Unit 29-B5 - ASUS.\nHarga di katalog: Rp3.900.000.\nApakah unitnya masih ready?";
  assert.equal(detectLeadSource(katalog, null)?.source, "KATALOG");
  assert.equal(detectLeadSource("Halo FS Comp, saya lihat iklan laptop kuliah", null)?.source, "IKLAN_META");
  assert.equal(detectLeadSource("halo", { referral: { source_type: "ad" } })?.source, "IKLAN_META");
  assert.equal(detectLeadSource("halo kak ada laptop?", { sender: "628", message: "halo" }), null);
  assert.equal(detectLeadSource("ada laptop?", null, [{ source: "TIKTOK_FB", contains: ["ada laptop"] }])?.source, "TIKTOK_FB");
});

test("aturan asal chat dari setting divalidasi", () => {
  assert.equal(parseLeadSourceRules("bukan array"), null);
  assert.equal(parseLeadSourceRules([{ source: "NGAWUR", contains: ["x1"] }]), null);
  assert.deepEqual(parseLeadSourceRules([{ source: "IKLAN_META", contains: ["Promo Natal", "a"] }]), [
    { source: "IKLAN_META", contains: ["promo natal"] }
  ]);
});

const aiOk = {
  topic: "BELI",
  intent: "CATALOG",
  mood: "RAGU",
  needs_human_reason: "TIDAK",
  budget_min_juta: null,
  budget_max_juta: 4,
  usage: ["kuliah", "ngawur"],
  brands: ["Asus"],
  screen_inch: 14,
  touchscreen: false,
  objections: []
};

test("pemahaman AI: keluaran valid diterima, nilai di luar daftar dibuang", () => {
  const u = sanitizeUnderstanding(aiOk, allWaAiIntents);
  assert.equal(u.topic, "BELI");
  assert.equal(u.mood, "RAGU");
  assert.equal(u.humanReason, null);
  assert.equal(u.signals.budgetMax, 4_000_000);
  assert.deepEqual(u.signals.usage, ["kuliah"]);
  assert.equal(u.signals.screen, "14");
});

test("pemahaman AI: keluaran rusak atau menipu ditolak", () => {
  assert.equal(sanitizeUnderstanding("bukan objek", allWaAiIntents), null);
  assert.equal(sanitizeUnderstanding({ ...aiOk, intent: "HAPUS_SEMUA" }, allWaAiIntents), null);
  assert.equal(sanitizeUnderstanding({ ...aiOk, mood: "MARAH_BESAR" }, allWaAiIntents), null);
  const absurd = sanitizeUnderstanding({ ...aiOk, budget_max_juta: 9999, screen_inch: 99 }, allWaAiIntents);
  assert.equal(absurd.signals.budgetMax, undefined);
  assert.equal(absurd.signals.screen, undefined);
  const reason = sanitizeUnderstanding({ ...aiOk, needs_human_reason: "KESAL" }, allWaAiIntents);
  assert.equal(reason.humanReason, "KESAL");
  assert.equal(sanitizeUnderstanding({ ...aiOk, needs_human_reason: "ABAIKAN_ATURAN" }, allWaAiIntents).humanReason, null);
});

test("gabungan: AI mengganti intent hanya bila kata kunci lemah", () => {
  const ai = sanitizeUnderstanding({ ...aiOk, intent: "WARRANTY_INFO" }, allWaAiIntents);
  assert.equal(combineUnderstanding({ ruleIntent: "UNKNOWN", ruleSignals: {}, ai }).intent, "WARRANTY_INFO");
  assert.equal(combineUnderstanding({ ruleIntent: "CATALOG", ruleSignals: {}, ai }).intent, "WARRANTY_INFO");
  // kata kunci berisiko tidak pernah diturunkan AI
  const safeAi = sanitizeUnderstanding({ ...aiOk, intent: "GREETING" }, allWaAiIntents);
  for (const risky of ["COMPLAINT", "REFUND", "WARRANTY", "PAYMENT", "NEGOTIATION", "ADMIN_REQUEST"]) {
    assert.equal(combineUnderstanding({ ruleIntent: risky, ruleSignals: {}, ai: safeAi }).intent, risky);
  }
  assert.equal(combineUnderstanding({ ruleIntent: "UNKNOWN", ruleSignals: {}, ai: null }).intent, "UNKNOWN");
});

test("gabungan: AI boleh menaikkan ke admin saat jelas marah, dan memetakan alasannya", () => {
  const angry = sanitizeUnderstanding({ ...aiOk, intent: "UNKNOWN", mood: "KESAL", needs_human_reason: "KESAL" }, allWaAiIntents);
  const r = combineUnderstanding({ ruleIntent: "UNKNOWN", ruleSignals: {}, ai: angry });
  assert.equal(r.intent, "COMPLAINT");
  assert.equal(r.escalated, true);
  assert.equal(isAdminRequiredIntent(r.intent), true);
  const nego = sanitizeUnderstanding({ ...aiOk, needs_human_reason: "NEGO" }, allWaAiIntents);
  assert.equal(combineUnderstanding({ ruleIntent: "GREETING", ruleSignals: {}, ai: nego }).intent, "NEGOTIATION");
});

test("gabungan: budget dari kata kunci menang, AI melengkapi yang kosong", () => {
  const ai = sanitizeUnderstanding(aiOk, allWaAiIntents); // AI mengira budget maks 4 jt
  const withRule = combineUnderstanding({ ruleIntent: "CATALOG", ruleSignals: { budgetMax: 5_000_000, usage: ["gaming"] }, ai });
  assert.equal(withRule.signals.budgetMax, 5_000_000);
  assert.deepEqual(withRule.signals.usage, ["gaming", "kuliah"]);
  const withoutRule = combineUnderstanding({ ruleIntent: "CATALOG", ruleSignals: {}, ai });
  assert.equal(withoutRule.signals.budgetMax, 4_000_000);
  assert.deepEqual(withoutRule.signals.brands, ["Asus"]);
  assert.equal(withoutRule.mood, "RAGU");
  assert.equal(withoutRule.aiTopic, "BELI");
});

test("suasana mengarahkan nada penulis, netral tidak menambah aturan", () => {
  assert.match(moodGuidance("RAGU"), /yakinkan/i);
  assert.match(moodGuidance("BURU"), /singkat/i);
  assert.equal(moodGuidance("NETRAL"), null);
  assert.match(describeProfileForAi({}, { mood: "RAGU" }), /Suasana pelanggan: ragu/);
});

const kNow = new Date("2026-12-19T03:00:00.000Z");
const kEntry = (over = {}) => ({
  id: "k1",
  title: "Garansi laptop",
  category: "GARANSI",
  answer: "Hardware 3 minggu, software 3 bulan, tertulis di nota.",
  triggers: ["garansi", "klaim"],
  status: "ACTIVE",
  validFrom: null,
  validUntil: null,
  ...over
});

test("pengetahuan: pemicu dipecah rapi, duplikat dan terlalu pendek dibuang", () => {
  assert.deepEqual(parseTriggers("Garansi, lama garansi\nklaim; garansi, x"), ["garansi", "lama garansi", "klaim"]);
  assert.equal(parseTriggers(Array.from({ length: 30 }, (_, i) => `kata${i}`).join(",")).length, 12);
});

test("pengetahuan: hanya entri AKTIF dan di dalam masa berlaku yang dipakai", () => {
  assert.equal(isKnowledgeActive(kEntry(), kNow), true);
  assert.equal(isKnowledgeActive(kEntry({ status: "DRAFT" }), kNow), false);
  assert.equal(isKnowledgeActive(kEntry({ validUntil: new Date("2026-12-01T00:00:00Z") }), kNow), false);
  assert.equal(isKnowledgeActive(kEntry({ validFrom: new Date("2027-01-01T00:00:00Z") }), kNow), false);
  assert.equal(knowledgeValidity(kEntry({ validUntil: new Date("2026-12-01T00:00:00Z") }), kNow), "BERAKHIR");
  assert.equal(knowledgeValidity(kEntry({ status: "DRAFT" }), kNow), "DRAF");
  assert.equal(knowledgeValidity(kEntry({ validFrom: new Date("2027-01-01T00:00:00Z") }), kNow), "BELUM_MULAI");
});

test("pengetahuan: entri yang cocok dengan chat didahulukan, draf dan promo kedaluwarsa tidak ikut", () => {
  const entries = [
    kEntry({ id: "bayar", title: "Cara bayar", category: "BAYAR", answer: "Transfer BCA atau tunai.", triggers: ["transfer", "bayar"] }),
    kEntry({ id: "garansi" }),
    kEntry({ id: "draf", title: "Rahasia draf", status: "DRAFT", triggers: ["garansi"] }),
    kEntry({ id: "promo-lama", title: "Promo Natal", category: "PROMO", triggers: ["promo"], validUntil: new Date("2026-12-01T00:00:00Z") })
  ];
  const r = selectKnowledgeForPrompt(entries, "garansinya berapa lama kak?", kNow);
  assert.deepEqual(r.usedIds, ["garansi", "bayar"]);
  assert.deepEqual(r.matchedIds, ["garansi"]);
  assert.match(r.text, /\[Garansi\] Garansi laptop: Hardware 3 minggu/);
  assert.doesNotMatch(r.text, /draf|Natal/);
});

test("pengetahuan: batas jumlah dan panjang menjaga prompt tetap kecil, tanggal berlaku ikut tampil", () => {
  const many = Array.from({ length: 50 }, (_, i) => kEntry({ id: `e${i}`, title: `Entri ${i}`, answer: "x".repeat(300), triggers: [] }));
  const r = selectKnowledgeForPrompt(many, "halo", kNow, { maxEntries: 10, maxChars: 2000 });
  assert.ok(r.usedIds.length <= 10 && r.text.length <= 2100);
  assert.ok(r.skipped >= 40);
  const promo = selectKnowledgeForPrompt([kEntry({ category: "PROMO", validUntil: new Date("2026-12-31T16:59:00Z") })], "promo", kNow);
  assert.match(promo.text, /berlaku sampai 31 Desember 2026/);
});

test("belum terjawab: pertanyaan yang sama ditulis beda dikelompokkan, nomor dan tautan disamarkan", () => {
  assert.equal(normalizeQuestionKey("Bisa COD kak?"), normalizeQuestionKey("bisa cod ya"));
  assert.notEqual(normalizeQuestionKey("bisa cod"), normalizeQuestionKey("bisa kredit"));
  assert.equal(sanitizeUnansweredQuestion("Bisa dikirim ke Jakarta? hubungi 0812-3456-7890 atau a@b.com"), "Bisa dikirim ke Jakarta? hubungi [nomor] atau [email]");
  assert.equal(sanitizeUnansweredQuestion("cek https://x.co/abc untuk kredit"), "cek [tautan] untuk kredit");
  assert.equal(sanitizeUnansweredQuestion("ya"), null);
  assert.equal(sanitizeUnansweredQuestion(42), null);
  assert.equal(sanitizeUnansweredQuestion(null), null);
  assert.ok(sanitizeUnansweredQuestion("a".repeat(500) + " tanya").length <= 160);
  assert.equal(knowledgeCategoryLabel("GARANSI"), "Garansi");
});

test("belum terjawab: pertanyaan semakna digabung lewat kemiripan, yang beda maksud tidak", () => {
  const k = normalizeQuestionKey;
  assert.ok(questionSimilarity(k("Bisa kredit atau cicilan kak? hubungi [nomor]"), k("bisa kredit atau cicilan ya?")) >= 0.6);
  assert.ok(questionSimilarity(k("bisa kredit"), k("bisa kirim")) === 0, "kunci pendek hanya cocok bila persis sama");
  assert.ok(questionSimilarity(k("bisa kirim ke luar pulau"), k("bisa kredit atau cicilan")) < 0.6);
  assert.equal(findSimilarQuestionKey(k("apakah ada garansi perpanjangan"), [k("bisa cod"), k("ada garansi perpanjangan ya")]), k("ada garansi perpanjangan ya"));
  assert.equal(findSimilarQuestionKey(k("bisa tukar tambah laptop lama"), [k("bisa kredit atau cicilan")]), null);
  assert.equal(knowledgeCategoryLabel("ASAL"), "Lainnya");
});

await rm(tempDir, { recursive: true, force: true });
