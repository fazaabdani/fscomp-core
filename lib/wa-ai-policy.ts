import type {
  WaConversationStatus,
  WaCustomerAiPolicy,
  WaLeadScore,
  WaRiskLevel
} from "@prisma/client";

export type WaAiIntent =
  | "GREETING"
  | "CATALOG"
  | "ADDRESS"
  | "HOURS"
  | "GENERAL_SERVICE"
  | "TROUBLESHOOTING"
  | "STOCK_SIMPLE"
  | "HOT_LEAD"
  | "PAYMENT"
  | "PAYMENT_INFO"
  | "NEGOTIATION"
  | "COMPLAINT"
  | "WARRANTY"
  | "WARRANTY_INFO"
  | "REFUND"
  | "ADMIN_REQUEST"
  | "UNKNOWN";

export type WaAiPolicyInput = {
  customerPolicy: WaCustomerAiPolicy;
  status: WaConversationStatus;
  leadScore: WaLeadScore;
  riskLevel: WaRiskLevel;
  intent: WaAiIntent;
  aiTakeoverAllowed: boolean;
  lastAdminResponseAt?: Date | null;
  now?: Date;
  settings?: {
    outsideHoursMessageEnabled?: boolean;
    active24Hours?: boolean;
    operationalHours?: StoreOperationalHours;
  };
};

export type WaAiPolicyDecision = {
  action: "AUTO_REPLY" | "BRIDGE_AND_HANDOVER" | "HANDOVER_ADMIN" | "BLOCK_AI";
  nextStatus?: WaConversationStatus;
  notifyAdmin: boolean;
  allowSafeCatalog: boolean;
  outsideOperationalHours: boolean;
  reason: string;
};

export type StoreOperationalHours = {
  timezone: string;
  days: Array<{ day: number; open: string; close: string }>;
};

const adminRequiredIntents = new Set<WaAiIntent>([
  "PAYMENT",
  "NEGOTIATION",
  "COMPLAINT",
  "WARRANTY",
  "REFUND",
  "ADMIN_REQUEST"
]);

/**
 * "UNKNOWN" masuk sini juga (bukan cuma default fallback jauh di bawah) karena semua intent
 * yang benar-benar berisiko (komplain, refund, garansi, pembayaran, nego, minta admin) sudah
 * lebih dulu ditangkap cabang adminRequiredIntents/RISK di atas. Begitu sampai ke sini, "tidak
 * cocok kata kunci mana pun" itu jauh lebih sering berarti "obrolan biasa/lanjutan yang keyword
 * list-nya belum lengkap" (mis. "saya mba mba bukan mas") ketimbang sesuatu yang genuinely
 * berbahaya — jadi dianggap aman untuk AI coba jawab (dia sendiri sudah diinstruksikan nanya
 * balik kalau memang tidak paham), bukan langsung serah-admin permanen.
 */
const safeIntents = new Set<WaAiIntent>([
  "GREETING",
  "CATALOG",
  "ADDRESS",
  "HOURS",
  "STOCK_SIMPLE",
  "PAYMENT_INFO",
  "WARRANTY_INFO",
  "UNKNOWN"
]);

/**
 * Jam buka toko (konfirmasi Faza 19 Des 2026): Senin-Sabtu 09.00-17.00, Ahad libur.
 * Di luar jam itu tutup kecuali sudah janjian dengan admin. Hari yang tidak ada di daftar = tutup.
 */
export const defaultStoreOperationalHours: StoreOperationalHours = {
  timezone: "Asia/Jakarta",
  days: [
    { day: 1, open: "09:00", close: "17:00" },
    { day: 2, open: "09:00", close: "17:00" },
    { day: 3, open: "09:00", close: "17:00" },
    { day: 4, open: "09:00", close: "17:00" },
    { day: 5, open: "09:00", close: "17:00" },
    { day: 6, open: "09:00", close: "17:00" }
  ]
};

export const storeHoursText = "Senin-Sabtu pukul 09.00-17.00 (Ahad libur)";

function timeToMinutes(value: string) {
  const [hour = "0", minute = "0"] = value.split(":");
  return Number(hour) * 60 + Number(minute);
}

function datePartsInTimeZone(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const dayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    day: dayMap[get("weekday")] ?? 0,
    minuteOfDay: Number(get("hour")) * 60 + Number(get("minute"))
  };
}

export function isWithinOperationalHours(date = new Date(), schedule = defaultStoreOperationalHours) {
  const current = datePartsInTimeZone(date, schedule.timezone);
  const today = schedule.days.find((item) => item.day === current.day);
  if (!today) return false;

  const open = timeToMinutes(today.open);
  const close = timeToMinutes(today.close);

  if (open === close) return true;
  if (open < close) return current.minuteOfDay >= open && current.minuteOfDay <= close;
  return current.minuteOfDay >= open || current.minuteOfDay <= close;
}

export function decideWaAiPolicy(input: WaAiPolicyInput): WaAiPolicyDecision {
  const schedule = input.settings?.operationalHours ?? defaultStoreOperationalHours;
  const outsideOperationalHours = !isWithinOperationalHours(input.now ?? new Date(), schedule);

  if (input.customerPolicy === "BLOCKED_AI") {
    return {
      action: "BLOCK_AI",
      notifyAdmin: false,
      allowSafeCatalog: false,
      outsideOperationalHours,
      reason: "customer_policy_blocked"
    };
  }

  if (input.customerPolicy === "ADMIN_ONLY" || input.customerPolicy === "VIP_ADMIN_ONLY") {
    return {
      action: "HANDOVER_ADMIN",
      nextStatus: "WAITING_ADMIN",
      notifyAdmin: true,
      allowSafeCatalog: false,
      outsideOperationalHours,
      reason: "customer_policy_admin_only"
    };
  }

  if (input.status === "WAITING_ADMIN" || input.status === "PENDING_ADMIN") {
    return {
      action: "HANDOVER_ADMIN",
      nextStatus: input.status,
      notifyAdmin: input.status === "WAITING_ADMIN",
      allowSafeCatalog: false,
      outsideOperationalHours,
      reason: "conversation_waiting_admin"
    };
  }

  if (input.lastAdminResponseAt && !input.aiTakeoverAllowed) {
    return {
      action: "HANDOVER_ADMIN",
      nextStatus: "WAITING_ADMIN",
      notifyAdmin: false,
      allowSafeCatalog: false,
      outsideOperationalHours,
      reason: "admin_already_responded"
    };
  }

  if (input.riskLevel === "RISK" || adminRequiredIntents.has(input.intent)) {
    return {
      action: "HANDOVER_ADMIN",
      nextStatus: "WAITING_ADMIN",
      notifyAdmin: true,
      allowSafeCatalog: false,
      outsideOperationalHours,
      reason: input.riskLevel === "RISK" ? "risk_detected" : "admin_required_intent"
    };
  }

  if (input.leadScore === "HOT" || input.intent === "HOT_LEAD") {
    return {
      action: "BRIDGE_AND_HANDOVER",
      nextStatus: "WAITING_ADMIN",
      notifyAdmin: true,
      allowSafeCatalog: false,
      outsideOperationalHours,
      reason: "hot_lead"
    };
  }

  if (input.customerPolicy === "AUTO_SAFE" && input.intent === "GENERAL_SERVICE") {
    return {
      action: "AUTO_REPLY",
      nextStatus: "OPEN",
      notifyAdmin: true,
      allowSafeCatalog: false,
      outsideOperationalHours,
      reason: outsideOperationalHours ? "safe_auto_reply_outside_hours" : "general_service_inquiry"
    };
  }

  /**
   * "TROUBLESHOOTING" (gejala teknis umum: rusak/error/lemot/nge-hang, dst) sengaja dipisah dari
   * "COMPLAINT" (komplain/keluhan eksplisit). Beda dengan GENERAL_SERVICE, di sini allowSafeCatalog
   * true supaya AI benar-benar kasih jawaban (analisa awal + arahkan bawa ke toko), bukan template
   * tetap - lihat hardSafetyPreamble di wa-ai-catalog-reply.ts untuk aturan "wajib arahkan ke toko"-nya.
   */
  if (input.customerPolicy === "AUTO_SAFE" && input.intent === "TROUBLESHOOTING") {
    return {
      action: "AUTO_REPLY",
      nextStatus: "OPEN",
      notifyAdmin: true,
      allowSafeCatalog: true,
      outsideOperationalHours,
      reason: outsideOperationalHours ? "safe_auto_reply_outside_hours" : "troubleshooting_inquiry"
    };
  }

  if (input.customerPolicy === "AUTO_SAFE" && safeIntents.has(input.intent)) {
    return {
      action: "AUTO_REPLY",
      nextStatus: "OPEN",
      notifyAdmin: false,
      allowSafeCatalog: true,
      outsideOperationalHours,
      reason: outsideOperationalHours ? "safe_auto_reply_outside_hours" : "safe_auto_reply"
    };
  }

  return {
    action: "HANDOVER_ADMIN",
    nextStatus: "PENDING_ADMIN",
    notifyAdmin: true,
    allowSafeCatalog: false,
    outsideOperationalHours,
    reason: "unknown_or_unsafe"
  };
}

/**
 * Semua pola memakai batas kata (\b). Tanpa itu, "kurang lebih" terbaca nego, "internetan" terbaca
 * nego ("net"), "specs" terbaca minta admin ("cs"), "lagi" terbaca laptop lag, dan percakapan
 * langsung terkunci ke admin (ditemukan 12 Des 2026, lihat docs/ANALISIS_BOT_WA_2026-12-12.md).
 */
const patterns = {
  adminRequest: /\b(admin\w*|manusia|cs|orangnya|operator)\b/,
  refund: /\b(marah|kecewa|refund|balikin uang|kembalikan uang|uang kembali)\b/,
  complaint: /\b(komplain\w*|keluhan)\b/,
  warrantyClaim: /\b(klaim\w*|claim)\b/,
  warranty: /\bgaransi\w*/,
  // "garansi" + masalah/riwayat pembelian = klaim sungguhan, bukan tanya-tanya sebelum beli
  warrantyProblem:
    /\b(rusak\w*|mati|error\w*|bermasalah|lemot|blank|nge-?hang\w*|ga bisa|gak bisa|tidak bisa|kemarin|minggu lalu|bulan lalu|sudah beli|udah beli|beli di sini|beli disini|nota)\b/,
  service:
    /\b(servis\w*|service\w*|rakit pc|rakit komputer|reparasi\w*|perbaikan|(?:instal|install) ulang|upgrade|ganti (?:keyboard|lcd|layar|baterai|batre|ssd|hdd|charger|kipas|engsel))\b/,
  troubleshooting:
    /\b(rusak\w*|bermasalah|tidak normal|mati|error\w*|lemot\w*|nge-?hang\w*|hang|ngadat\w*|nge-?lag|lag|lagging|blank|bluescreen|tidak mau nyala|ga mau nyala|gak mau nyala|overheat)\b/,
  // transfer/DP/booking yang sudah niat bayar = admin. Tanya cara bayar biasa = PAYMENT_INFO
  payment:
    /\b(rekening|no rek|norek|bukti (?:transfer|tf)|(?:sudah|udah) (?:transfer|tf|bayar)|mau (?:transfer|tf|dp|bayar|booking)|saya (?:transfer|dp|bayar)|booking\w*|pelunasan|lunasi)\b/,
  negotiation:
    /\b(nego\w*|tawar\w*|diskon|kurangin|dikurangi|bisa kurang(?! lebih)|kurang dikit|harga pas|pasnya|net|potongan|murahin|murah dikit)\b/,
  hotLead: /\b(jadi ambil|mau ambil|deal|fix|langsung ambil|saya ambil)\b/,
  paymentInfo: /\b(transfer\w*|tf|dp|bayar\w*|pembayaran|cod|cicil\w*|kredit|qris|tempo|ewallet|cash|tunai)\b/,
  stock: /\b(stok|stock|ready|ada unit|tersedia|masih ada)\b/,
  catalog:
    /\b(katalog|laptop|notebook|produk|rekomen\w*|budget|thinkpad|ideapad|vivobook|latitude|macbook|ryzen|inch|inci|jutaan|juta|jt)\b/,
  hours: /\b(jam buka|buka jam|tutup jam|hari ini buka|jam berapa (?:buka|tutup)|libur|buka (?:nggak|ga|gak|tidak))\b/,
  address: /\b(alamat|lokasi|maps|toko|dimana|di mana)\b/,
  greeting: /\b(halo|hai|hi|hello|assalam\w*|selamat|pagi|siang|sore|malam|permisi)\b/
};

export function inferWaAiIntent(message: string): WaAiIntent {
  const text = message.toLowerCase();
  if (patterns.adminRequest.test(text)) return "ADMIN_REQUEST";
  if (patterns.refund.test(text)) return "REFUND";
  if (patterns.complaint.test(text)) return "COMPLAINT";
  if (patterns.warrantyClaim.test(text)) return "WARRANTY";
  if (patterns.warranty.test(text)) {
    return patterns.warrantyProblem.test(text) ? "WARRANTY" : "WARRANTY_INFO";
  }
  if (patterns.service.test(text)) return "GENERAL_SERVICE";
  if (patterns.troubleshooting.test(text)) return "TROUBLESHOOTING";
  if (patterns.payment.test(text)) return "PAYMENT";
  if (patterns.negotiation.test(text)) return "NEGOTIATION";
  if (patterns.hotLead.test(text)) return "HOT_LEAD";
  if (patterns.paymentInfo.test(text)) return "PAYMENT_INFO";
  if (patterns.stock.test(text)) return "STOCK_SIMPLE";
  if (patterns.catalog.test(text)) return "CATALOG";
  if (patterns.hours.test(text)) return "HOURS";
  if (patterns.address.test(text)) return "ADDRESS";
  if (patterns.greeting.test(text)) return "GREETING";
  return "UNKNOWN";
}

/**
 * Nomor yang sama dipakai untuk jual-beli laptop DAN servis/rakit PC. Topik dipakai untuk memilah
 * keduanya. Topik bersifat lengket (sticky): "berapa biayanya?" setelah pelanggan bilang laptopnya
 * rusak tetap SERVIS, bukan tiba-tiba ditawari laptop.
 */
export type WaAiTopic = "BELI" | "SERVIS" | "RAKIT" | "BELUM_JELAS";

const topicPatterns = {
  rakit: /\brakit\b/,
  // kata kerja servis yang jelas
  service:
    /\b(servis\w*|service\w*|reparasi\w*|perbaik\w*|(?:instal|install) ulang|ganti (?:keyboard|lcd|layar|baterai|batre|ssd|hdd|charger|kipas|engsel)|bersihin|cleaning|virus)\b/,
  // gejala kerusakan
  symptom:
    /\b(rusak\w*|lemot\w*|error\w*|bluescreen|blank|hang|nge-?hang\w*|ngadat\w*|nge-?lag|lag|mati|tumpah|kesiram|jatuh|retak|pecah|tidak mau nyala|ga mau nyala|gak mau nyala)\b/,
  buy: /\b(beli|membeli|budget|rekomen\w*|stok|stock|ready|katalog|jutaan|second|bekas|laptop baru|ada laptop|ada unit|cari laptop|cari unit)\b|\b\d+(?:[.,]\d+)?\s?(?:jt|juta)\b/
};

/** Topik dari satu pesan; null kalau pesannya sendiri tidak menunjukkan topik (mis. "berapa biayanya?"). */
export function detectWaAiTopic(message: string): WaAiTopic | null {
  const text = message.toLowerCase();
  if (topicPatterns.rakit.test(text)) return "RAKIT";
  const serviceHit = topicPatterns.service.test(text) || topicPatterns.symptom.test(text);
  const buyHit = topicPatterns.buy.test(text);
  if (serviceHit && buyHit) return "BELUM_JELAS";
  if (serviceHit) return "SERVIS";
  if (buyHit) return "BELI";
  return null;
}

/** Topik berlaku sekarang: dari pesan ini kalau jelas, kalau tidak lanjutkan topik sebelumnya. */
export function resolveWaAiTopic(message: string, previous: WaAiTopic | null | undefined): WaAiTopic {
  return detectWaAiTopic(message) ?? previous ?? "BELUM_JELAS";
}

const handoverBridgeReasons = new Set(["admin_required_intent", "risk_detected", "unknown_or_unsafe"]);

/**
 * Pesan jembatan ("saya teruskan ke admin") hanya dikirim SEKALI, saat pertama kali diserahkan.
 * Selama percakapan sudah di tangan admin (atau pelanggan VIP/admin-only), bot diam, bukan
 * mengulang template tiap ada pesan masuk.
 */
export function handoverSendsBridgeMessage(reason: string): boolean {
  return handoverBridgeReasons.has(reason);
}

export function isStoreOpenNow(date = new Date(), schedule = defaultStoreOperationalHours) {
  return isWithinOperationalHours(date, schedule);
}

/**
 * Ditemukan dari tes langsung: customer bilang "Saya Mba Mba bukan Mas" untuk koreksi sapaan AI.
 * Sengaja dibuat sempit - cuma nyala kalau ada pola eksplisit "bukan mas"/"bukan mbak", bukan
 * sekadar kata "mas"/"mbak" muncul di kalimat (mis. ngomongin orang lain) - supaya tidak salah
 * simpan preferensi dari kalimat yang tidak benar-benar koreksi.
 */
export function detectWaGreetingCorrection(message: string): "Mas" | "Mbak" | null {
  const text = message.toLowerCase();
  const negatedMas = /\bbukan\s+mas\b/.test(text);
  const negatedMbak = /\bbukan\s+mbak?\b/.test(text);
  if (negatedMas && !negatedMbak) return "Mbak";
  if (negatedMbak && !negatedMas) return "Mas";
  return null;
}

/** Jeda standar sebelum bot membalas, supaya beberapa gelembung chat dijawab sekali. */
export const defaultReplyDebounceSeconds = 15;
export const maxReplyDebounceSeconds = 60;

/**
 * Berapa lama menunggu gelembung berikutnya. 0 = langsung (mis. jalur n8n lama dan tes).
 * Pertanyaan utuh ("...?" atau kalimat panjang) dijawab lebih cepat; potongan pendek
 * ("kak", "halo", "ada laptop") ditunggu lebih lama karena biasanya masih disambung.
 */
export function replyDelayMs(lastMessage: string, baseSeconds: number = defaultReplyDebounceSeconds): number {
  const base = Math.min(Math.max(Number.isFinite(baseSeconds) ? baseSeconds : defaultReplyDebounceSeconds, 0), maxReplyDebounceSeconds);
  if (base === 0) return 0;
  const text = lastMessage.trim();
  const looksComplete = text.endsWith("?") || text.length >= 40;
  const looksFragment = text.length <= 12 && !text.endsWith("?");
  const factor = looksComplete ? 0.6 : looksFragment ? 1.5 : 1;
  return Math.round(base * factor * 1000);
}

/**
 * Gelembung masuk yang belum dijawab: semua pesan INBOUND setelah pesan keluar (bot/admin/sistem)
 * terakhir. Input diurutkan terbaru dulu; hasil diurutkan terlama dulu. Kalau admin sudah
 * membalas setelah pelanggan menulis, hasilnya kosong, jadi bot tidak menimpali.
 */
export function collectPendingInbound(newestFirst: Array<{ direction: string; body: string }>): string[] {
  const pending: string[] = [];
  for (const message of newestFirst) {
    if (message.direction !== "INBOUND") break;
    pending.push(message.body);
  }
  return pending.reverse();
}

/** Intent yang selalu diserahkan ke admin (bayar, nego, komplain, klaim garansi, refund, minta admin). */
export function isAdminRequiredIntent(intent: WaAiIntent): boolean {
  return adminRequiredIntents.has(intent);
}

export const allWaAiIntents: WaAiIntent[] = [
  "GREETING",
  "CATALOG",
  "ADDRESS",
  "HOURS",
  "GENERAL_SERVICE",
  "TROUBLESHOOTING",
  "STOCK_SIMPLE",
  "HOT_LEAD",
  "PAYMENT",
  "PAYMENT_INFO",
  "NEGOTIATION",
  "COMPLAINT",
  "WARRANTY",
  "WARRANTY_INFO",
  "REFUND",
  "ADMIN_REQUEST",
  "UNKNOWN"
];
