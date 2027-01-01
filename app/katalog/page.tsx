import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { CheckCircle2, Grid2X2, LayoutGrid, List, MapPin, MessageCircle, MessageSquareQuote, Search, ShieldCheck, SlidersHorizontal, Sparkles, Star, TrendingUp, Truck, Wallet } from "lucide-react";
import { CopyWaButton } from "@/app/CopyWaButton";
import { CatalogPhoto } from "@/app/components/CatalogPhoto";
import { formatRupiah } from "@/lib/api";
import { brandOf } from "@/lib/catalog-image";
import { getAppSettings, getCatalogAnnouncement } from "@/lib/app-settings";
import { RECENT_SOLD_WINDOW_DAYS, RECENT_SOLD_WINDOW_LABEL, STORE_SOLD_CLAIM } from "@/lib/store-facts";
import { getCatalogPageData, getRecentSoldUnitsCount, getPublishedTestimonials, pickFeaturedUnits } from "@/lib/catalog-page-data";
import { getCurrentUser } from "@/lib/session";
import { JsonLd } from "@/app/components/JsonLd";
import { CATALOG_SEO_DESCRIPTION, CATALOG_SEO_TITLE, catalogJsonLd } from "@/lib/seo";
import { CatalogFilterShell } from "./CatalogFilterShell";
import { KatalogDynamics } from "./KatalogDynamics";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: CATALOG_SEO_TITLE,
  description: CATALOG_SEO_DESCRIPTION,
  // Semua variasi filter/urutan (?q=, ?sort=, ?view=, dst) menunjuk ke satu URL kanonik.
  alternates: { canonical: "/katalog" },
  openGraph: {
    title: CATALOG_SEO_TITLE,
    description: CATALOG_SEO_DESCRIPTION,
    url: "/katalog",
    // Gambar 1200x630 JPG (<300 KB): WhatsApp/Facebook menampilkan pratinjau dengan baik; logo WebP persegi tidak.
    images: [{ url: "/branding/og-katalog.jpg", width: 1200, height: 630, alt: "Katalog Laptop Second FS Comp" }],
    type: "website"
  },
  twitter: {
    card: "summary_large_image",
    title: CATALOG_SEO_TITLE,
    description: CATALOG_SEO_DESCRIPTION,
    images: ["/branding/og-katalog.jpg"]
  }
};

function waLink(unit: { nomorUnit: string; model: string; hargaJualRekomendasi: number }) {
  const text = [
    "Assalamu'alaikum FS Comp.",
    `Saya tertarik dengan Unit ${unit.nomorUnit} - ${unit.model}.`,
    `Harga di katalog: ${formatRupiah(unit.hargaJualRekomendasi)}.`,
    "Apakah unitnya masih ready?"
  ].join("\n");
  return `https://wa.me/62816660056?text=${encodeURIComponent(text)}`;
}

type CatalogUnit = {
  id: string;
  nomorUnit: string;
  model: string;
  processor: string;
  ram: string;
  ssd: string;
  lcdSize: string;
  lcdResolution: string;
  isTouchscreen: boolean;
  descriptionHighlight: string;
  hargaJualRekomendasi: number;
  catalogImageUrl: string;
  stockLocation: string;
  windowsVersion: string;
  latestQcAt: string;
};

type CatalogFilters = {
  q: string;
  sort: string;
  lokasi: string;
  merek: string;
  processor: string;
  ram: string;
  storage: string;
  windows: string;
  touchscreen: string;
  harga: string;
  view: string;
};

function singleParam(value?: string | string[]) {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

function capacityNumber(value: string) {
  const match = value.match(/(\d+)\s*(GB|TB)/i);
  if (!match) return 0;
  const number = Number(match[1]);
  return match[2].toUpperCase() === "TB" ? number * 1024 : number;
}

function ramLabel(value: string) {
  const size = capacityNumber(value);
  return size ? `${size}GB` : value;
}

function storageLabel(value: string) {
  const size = capacityNumber(value);
  return size ? `${size}GB` : value;
}

const MODEL_CASE: Record<string, string> = {
  THINKPAD: "ThinkPad", IDEAPAD: "IdeaPad", MACBOOK: "MacBook", ELITEBOOK: "EliteBook", PROBOOK: "ProBook",
  ZENBOOK: "ZenBook", VIVOBOOK: "VivoBook", EXPERTBOOK: "ExpertBook", CHROMEBOOK: "Chromebook", IMAC: "iMac"
};
const KEEP_UPPER = new Set(["HP", "MSI", "LG", "AIO", "LCD", "SSD", "RAM", "PC", "AMD", "FHD", "HD", "UHD", "IPS", "OLED", "NVIDIA", "RTX", "GTX"]);

// Hanya untuk tampilan: "LENOVO THINKPAD X13 GEN 2" menjadi "Lenovo ThinkPad X13 Gen 2". Data di database tidak berubah.
function prettyText(value: string) {
  return value
    .split(/\s+/)
    .map((word) => {
      if (/[a-z]/.test(word)) return word; // sudah campuran huruf besar-kecil, biarkan
      const upper = word.toUpperCase();
      if (MODEL_CASE[upper]) return MODEL_CASE[upper];
      if (/^I[3579]|^I[3579]-/.test(upper)) return `i${upper.slice(1)}`;
      if (/\d/.test(upper) || KEEP_UPPER.has(upper)) return upper;
      return upper.charAt(0) + upper.slice(1).toLowerCase();
    })
    .join(" ");
}

// "14 INCH FHD" -> '14" FHD'. Kata Touchscreen dan keterangan dalam kurung dibuang karena ditampilkan terpisah.
function prettyScreen(lcdSize: string) {
  const raw = lcdSize.replace(/touchscreen/gi, "").replace(/\([^)]*\)/g, "").trim();
  const match = raw.match(/^(\d+(?:[.,]\d+)?)\s*(?:inch|inci)?\s*(.*)$/i);
  if (!match) return raw;
  return [`${match[1]}"`, match[2].trim()].filter(Boolean).join(" ");
}

function distinctResolution(lcdSize: string, lcdResolution: string) {
  if (!lcdResolution) return "";
  return lcdResolution.trim().toLowerCase() === lcdSize.trim().toLowerCase() ? "" : lcdResolution;
}

function processorFamily(value: string) {
  const match = value.match(/i([3579])/i);
  return match ? `Core i${match[1]}` : "Lainnya";
}

function uniqueSorted(values: string[]) {
  return Array.from(new Set(values.filter(Boolean))).sort((a, b) => a.localeCompare(b, "id", { numeric: true }));
}

// ===== Pencarian katalog: kalimat biasa harus ketemu =====
// Dulu seluruh ketikan dicocokkan sebagai satu potongan teks, sehingga "ram 8 prosesor i5" atau "laptop" tidak menemukan apa pun.
// Sekarang ketikan dipecah: angka RAM/SSD dibaca sebagai spek, kata umum diabaikan, sisanya dicocokkan satu per satu.
const SEARCH_STOP_WORDS = new Set([
  "laptop", "notebook", "komputer", "pc", "second", "seken", "bekas", "murah", "harga", "unit", "tipe", "type", "yang", "untuk", "buat",
  "dengan", "dan", "atau", "di", "ke", "ada", "cari", "mau", "butuh", "prosesor", "processor", "cpu", "core", "intel", "windows", "win", "layar", "inch", "inci", "ram", "ssd", "hdd", "gb", "tb", "storage"
]);

type ParsedQuery = { ram: number | null; ssd: number | null; gen: number | null; touch: boolean; words: string[] };

function parseSearchQuery(raw: string): ParsedQuery {
  let text = ` ${raw.toLowerCase().replace(/[,;]/g, " ")} `;
  let ram: number | null = null;
  let ssd: number | null = null;
  let gen: number | null = null;
  let touch = false;

  text = text.replace(/\bram\s*(\d{1,2})\s*(?:gb|g)?\b/g, (_m, n) => { ram = Number(n); return " "; });
  text = text.replace(/\b(?:ssd|hdd|storage|penyimpanan|memori)\s*(\d{2,4})\s*(?:gb|g)?\b/g, (_m, n) => { ssd = Number(n); return " "; });
  text = text.replace(/\bgen(?:erasi)?\s*(\d{1,2})\b/g, (_m, n) => { gen = Number(n); return " "; });
  text = text.replace(/\b(?:touch\s*screen|touchscreen|touch|sentuh|layar sentuh)\b/g, () => { touch = true; return " "; });

  const words = text.split(/\s+/).filter((w) => w && !SEARCH_STOP_WORDS.has(w));
  return { ram, ssd, gen, touch, words };
}

function unitSearchText(unit: CatalogUnit) {
  return [unit.nomorUnit, unit.model, unit.processor, unit.ram, unit.ssd, unit.lcdSize, unit.lcdResolution, unit.stockLocation, unit.windowsVersion]
    .join(" ")
    .toLowerCase();
}

// Mengembalikan { total syarat, syarat terpenuhi } untuk satu unit.
function queryMatch(unit: CatalogUnit, parsed: ParsedQuery) {
  const text = unitSearchText(unit);
  let total = 0;
  let hit = 0;
  const check = (ok: boolean) => { total += 1; if (ok) hit += 1; };
  if (parsed.ram !== null) check(capacityNumber(unit.ram) === parsed.ram);
  if (parsed.ssd !== null) check(capacityNumber(unit.ssd) === parsed.ssd);
  if (parsed.gen !== null) check(new RegExp(`gen\\s*${parsed.gen}\\b`, "i").test(unit.processor));
  if (parsed.touch) check(unit.isTouchscreen);
  for (const word of parsed.words) check(text.includes(word));
  return { total, hit };
}

function filterUnits(units: CatalogUnit[], filters: CatalogFilters) {
  const parsed = parseSearchQuery(filters.q);
  return units.filter((unit) => {
    const match = queryMatch(unit, parsed);
    if (match.total > 0 && match.hit < match.total) return false;
    if (filters.lokasi !== "semua" && unit.stockLocation.toLowerCase() !== filters.lokasi) return false;
    if (filters.merek && brandOf(unit.model).toLowerCase() !== filters.merek.toLowerCase()) return false;
    if (filters.processor && processorFamily(unit.processor) !== filters.processor) return false;
    if (filters.ram && ramLabel(unit.ram) !== filters.ram) return false;
    if (filters.storage && storageLabel(unit.ssd) !== filters.storage) return false;
    if (filters.windows && unit.windowsVersion !== filters.windows) return false;
    if (filters.touchscreen === "ya" && !unit.isTouchscreen) return false;
    if (filters.touchscreen === "tidak" && unit.isTouchscreen) return false;
    if (filters.harga === "maks-3" && unit.hargaJualRekomendasi > 3_000_000) return false;
    if (filters.harga === "3-5" && (unit.hargaJualRekomendasi <= 3_000_000 || unit.hargaJualRekomendasi > 5_000_000)) return false;
    if (filters.harga === "diatas-5" && unit.hargaJualRekomendasi <= 5_000_000) return false;
    return true;
  });
}

function sortUnits(units: CatalogUnit[], sort: string) {
  return [...units].sort((a, b) => {
    if (sort === "harga-termurah") return a.hargaJualRekomendasi - b.hargaJualRekomendasi;
    if (sort === "harga-tertinggi") return b.hargaJualRekomendasi - a.hargaJualRekomendasi;
    if (sort === "nama") return a.model.localeCompare(b.model);
    if (sort === "ram-terbesar") return capacityNumber(b.ram) - capacityNumber(a.ram);
    if (sort === "ssd-terbesar") return capacityNumber(b.ssd) - capacityNumber(a.ssd);
    if (sort === "unit") return a.nomorUnit.localeCompare(b.nomorUnit, "id", { numeric: true });
    return 0;
  });
}

function sortLabel(sort: string) {
  const labels: Record<string, string> = {
    unit: "Nomor unit",
    "harga-termurah": "Harga termurah",
    "harga-tertinggi": "Harga tertinggi",
    nama: "Nama/model",
    "ram-terbesar": "RAM terbesar",
    "ssd-terbesar": "SSD terbesar"
  };
  return labels[sort] ?? "Nomor unit";
}

function activeFilterText(filters: CatalogFilters) {
  const priceLabels: Record<string, string> = {
    "maks-3": "harga sampai Rp3 juta",
    "3-5": "harga Rp3-5 juta",
    "diatas-5": "harga di atas Rp5 juta"
  };
  const parts = [
    filters.q ? `cari "${filters.q}"` : "",
    filters.lokasi !== "semua" ? `lokasi ${filters.lokasi}` : "",
    filters.merek ? `merek ${filters.merek}` : "",
    filters.processor ? filters.processor : "",
    filters.ram ? `RAM ${filters.ram}` : "",
    filters.storage ? `SSD ${filters.storage}` : "",
    filters.windows ? filters.windows : "",
    filters.touchscreen === "ya" ? "touchscreen" : filters.touchscreen === "tidak" ? "non-touchscreen" : "",
    priceLabels[filters.harga] ?? ""
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : "semua unit ready";
}

function activeFilterCount(filters: CatalogFilters) {
  return [
    filters.q,
    filters.lokasi !== "semua" ? filters.lokasi : "",
    filters.merek,
    filters.processor,
    filters.ram,
    filters.storage,
    filters.windows,
    filters.touchscreen,
    filters.harga !== "semua" ? filters.harga : ""
  ].filter(Boolean).length;
}

function catalogHref(filters: CatalogFilters, overrides: Partial<CatalogFilters> = {}) {
  const next = { ...filters, ...overrides };
  const query = new URLSearchParams();
  if (next.q) query.set("q", next.q);
  if (next.sort !== "unit") query.set("sort", next.sort);
  if (next.lokasi !== "semua") query.set("lokasi", next.lokasi);
  if (next.merek) query.set("merek", next.merek);
  if (next.processor) query.set("processor", next.processor);
  if (next.ram) query.set("ram", next.ram);
  if (next.storage) query.set("storage", next.storage);
  if (next.windows) query.set("windows", next.windows);
  if (next.touchscreen) query.set("touchscreen", next.touchscreen);
  if (next.harga !== "semua") query.set("harga", next.harga);
  if (next.view !== "grid") query.set("view", next.view);
  const text = query.toString();
  return `/katalog${text ? `?${text}` : ""}#produk-ready`;
}

// Tambahkan tanda utm (sebelum #fragment) supaya klik dari daftar yang dibagikan admin terlihat di Analitik Katalog.
function trackedCatalogLink(catalogPath: string) {
  const [path, hash] = catalogPath.split("#");
  const joiner = path.includes("?") ? "&" : "?";
  return `https://core.fscomp.id${path}${joiner}utm_source=wa&utm_medium=admin&utm_campaign=daftar-unit${hash ? `#${hash}` : ""}`;
}

function catalogShareText(units: CatalogUnit[], filters: CatalogFilters, catalogPath: string) {
  const shownUnits = units.slice(0, 30);
  const lines = [
    "*Katalog Laptop Ready FS Comp*",
    `Filter: ${activeFilterText(filters)}`,
    `Urutan: ${sortLabel(filters.sort)}`,
    `Total: ${units.length} unit`,
    `Link katalog: ${trackedCatalogLink(catalogPath)}`,
    "",
    ...shownUnits.map((unit, index) => [
      `${index + 1}. ${unit.nomorUnit} - ${unit.model}`,
      `   ${unit.processor} / ${unit.ram} / ${unit.ssd} / ${unit.windowsVersion}`,
      `   ${formatRupiah(unit.hargaJualRekomendasi)} | ${unit.stockLocation}`
    ].join("\n")),
    units.length > shownUnits.length ? `\nMasih ada ${units.length - shownUnits.length} unit lain. Buka katalog untuk lihat lengkapnya.` : "",
    "",
    "Chat admin: 0816660056"
  ].filter(Boolean);
  return lines.join("\n");
}

function CatalogSection({
  title,
  subtitle,
  units,
  returnTo,
  view,
  icon,
  featured
}: {
  title: string;
  subtitle: string;
  units: CatalogUnit[];
  returnTo: string;
  view: string;
  icon?: ReactNode;
  featured?: boolean;
}) {
  return (
    <section className={`panel catalogPublicSection${featured ? " catalogPublicSectionFeatured" : ""}`}>
      <div className="panelHeader">
        <div>
          <p className="eyebrow">{subtitle}</p>
          <h2>{title}</h2>
        </div>
        {icon ?? <MapPin size={22} />}
      </div>
      <div className={`catalogPublicGrid catalogView-${view}`}>
        {units.map((unit, index) => (
          <article className="catalogPublicCard catalogReveal" key={unit.id}>
            <span className="catalogCardShine" aria-hidden="true" />
            <Link className="catalogCardCover" href={{ pathname: `/unit/${unit.id}`, query: { from: returnTo } }} aria-hidden="true" tabIndex={-1} />
            {featured ? (
              <span className="catalogHeroPill catalogCardFeaturedTag"><Star size={13} /> Rekomendasi</span>
            ) : null}
            <CatalogPhoto url={unit.catalogImageUrl} className="catalogImage" alt={`Foto ${unit.model}`} priority={index < 3} imageWidth={720} />
            <div className="catalogCardTop">
              <span className="unitNumber">{unit.nomorUnit}</span>
              <span className="statusPill green">{unit.stockLocation}</span>
            </div>
            <div>
              <h3>{prettyText(unit.model)}</h3>
            </div>
            <p className="catalogSpecLine">
              <strong>{prettyText(unit.processor)}</strong>
              <span>{unit.ram}</span>
              <span>{unit.ssd}</span>
            </p>
            <p className="catalogScreenLine">
              {prettyScreen(unit.lcdSize)}
              {unit.windowsVersion ? <span>{unit.windowsVersion}</span> : null}
              {unit.isTouchscreen ? <span className="catalogTouchTag">Touchscreen</span> : null}
            </p>
            {unit.descriptionHighlight ? <p className="catalogCardHighlight">{unit.descriptionHighlight}</p> : null}
            <div className="catalogTrustRow">
              <span><CheckCircle2 size={14} /> QC {unit.latestQcAt}</span>
              <span><ShieldCheck size={14} /> Garansi toko</span>
            </div>
            <strong className="catalogPrice">{formatRupiah(unit.hargaJualRekomendasi)}</strong>
            <div className="buttonRow catalogCardActions">
              <Link className="secondaryButton" href={{ pathname: `/unit/${unit.id}`, query: { from: returnTo } }}>Lihat Detail</Link>
              <a className="greenButton" href={waLink(unit)} target="_blank" rel="noreferrer"><MessageCircle size={17} /> Tanya Unit</a>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

function CatalogPageStyles() {
  return (
    <style dangerouslySetInnerHTML={{ __html: `
      .catalogFilterMobileButton,
      .catalogFilterBackdrop,
      .catalogFilterDrawerHeader,
      .catalogMobileSearchBar {
        display: none;
      }

      #produk-ready {
        scroll-margin-top: 110px;
      }

      .catalogFilterDrawer {
        display: block;
      }

      .catalogFilterPanel {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 12px;
        align-items: end;
        padding: 16px;
        border: 1px solid rgba(55, 163, 255, 0.34);
        border-radius: 10px;
        background:
          linear-gradient(135deg, rgba(8, 20, 36, 0.96), rgba(5, 17, 29, 0.94)),
          linear-gradient(90deg, rgba(34, 211, 238, 0.1), transparent);
      }

      .catalogFilterPanel label {
        display: grid;
        gap: 7px;
        color: #9ec1df;
        font-size: 12px;
        font-weight: 800;
      }

      .catalogFilterPanel input,
      .catalogFilterPanel select {
        width: 100%;
        min-height: 42px;
        border: 1px solid rgba(123, 175, 226, 0.34);
        border-radius: 8px;
        background: rgba(3, 13, 26, 0.86);
        color: #eaf6ff;
        padding: 0 12px;
        outline: none;
      }

      .catalogFilterPanel input:focus,
      .catalogFilterPanel select:focus {
        border-color: rgba(34, 211, 238, 0.82);
        box-shadow: 0 0 0 3px rgba(34, 211, 238, 0.12);
      }

      .catalogSearchField {
        grid-column: span 2;
      }

      .catalogSearchField span {
        display: inline-flex;
        align-items: center;
        gap: 7px;
      }

      .catalogFilterActions {
        display: flex;
        grid-column: span 2;
        gap: 8px;
        align-items: center;
        justify-content: flex-end;
      }

      .catalogResultBar {
        display: flex;
        flex-wrap: wrap;
        gap: 12px;
        align-items: center;
        justify-content: space-between;
        padding: 14px;
        border: 1px solid rgba(55, 163, 255, 0.34);
        border-radius: 10px;
        background: rgba(8, 20, 36, 0.88);
      }

      .catalogResultCount {
        display: grid;
        gap: 2px;
      }

      .catalogResultCount strong {
        color: #f8fbff;
        font-size: 28px;
        line-height: 1;
      }

      .catalogResultCount span {
        color: #9ec1df;
        font-size: 13px;
      }

      .catalogFilterActions .primaryButton,
      .catalogFilterActions .secondaryButton {
        min-height: 42px;
        white-space: nowrap;
      }

      .catalogShareBox {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        align-items: center;
        padding: 8px;
        border: 1px solid rgba(34, 211, 238, 0.28);
        border-radius: 8px;
        background: rgba(8, 22, 39, 0.72);
      }

      .catalogShareBox small {
        color: #9ec1df;
        font-weight: 700;
      }

      .catalogCardFeaturedTag {
        position: absolute;
        top: 12px;
        left: 12px;
        z-index: 2;
      }

      .catalogSocialProofPill {
        margin: 14px 0 2px;
      }

      .catalogAnnouncementBanner {
        display: grid;
        justify-items: center;
        gap: 14px;
        text-align: center;
        max-width: 460px;
        margin: 0 auto;
      }

      .catalogAnnouncementBanner img {
        max-width: 100%;
        max-height: 460px;
        width: 100%;
        border-radius: 8px;
        object-fit: contain;
      }

      .catalogAnnouncementBanner p,
      .catalogAnnouncementBanner a {
        margin: 0;
        color: var(--ink);
        font-size: 15px;
        line-height: 1.6;
        font-weight: 600;
      }

      .catalogAnnouncementBanner > a:first-child {
        display: block;
      }

      .catalogAnnouncementBannerSplit {
        justify-items: stretch;
        gap: 24px;
        text-align: left;
        max-width: none;
        margin: 0;
        grid-template-columns: minmax(200px, 300px) minmax(0, 1fr);
        align-items: center;
      }

      .catalogAnnouncementBannerSplit img {
        max-height: 340px;
        object-fit: cover;
      }

      @media (max-width: 720px) {
        .catalogAnnouncementBannerSplit {
          grid-template-columns: 1fr;
          text-align: center;
        }

        .catalogAnnouncementBannerSplit img {
          max-height: 300px;
        }
      }

      .catalogTestimonialGrid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
        gap: 14px;
      }

      .catalogTestimonialCard {
        display: grid;
        gap: 10px;
        align-content: start;
        padding: 16px;
        border: 1px solid rgba(55, 163, 255, 0.28);
        border-radius: 10px;
        background: rgba(8, 20, 36, 0.6);
      }

      .catalogTestimonialStars {
        color: #ffc857;
        font-size: 15px;
        letter-spacing: 2px;
      }

      .catalogTestimonialCard p {
        margin: 0;
        color: var(--ink);
        line-height: 1.6;
        font-style: italic;
      }

      .catalogTestimonialCard strong {
        color: var(--muted);
        font-size: 13px;
        font-weight: 700;
      }

      .catalogBrand {
        color: #38bdf8;
        font-size: 11px;
        font-weight: 900;
        letter-spacing: 0.08em;
        text-transform: uppercase;
      }

      .catalogPublicGrid {
        grid-template-columns: repeat(auto-fit, minmax(285px, 1fr));
      }

      .catalogView-compact {
        grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
      }

      .catalogView-compact .catalogPublicCard {
        gap: 8px;
        padding: 12px;
      }

      .catalogView-compact .catalogImage {
        aspect-ratio: 4 / 3;
      }

      .catalogView-compact .catalogTrustRow {
        display: none;
      }

      .catalogView-list {
        grid-template-columns: 1fr;
      }

      .catalogView-list .catalogPublicCard {
        grid-template-columns: minmax(190px, 250px) minmax(0, 1fr) auto;
        grid-template-rows: repeat(6, auto);
        column-gap: 18px;
        align-items: start;
      }

      .catalogView-list .catalogCardShine {
        display: none;
      }

      .catalogView-list .catalogImage {
        grid-column: 1;
        grid-row: 1 / -1;
        height: 100%;
        min-height: 210px;
      }

      .catalogView-list .catalogCardTop,
      .catalogView-list .catalogPublicCard > div:not(.catalogCardActions):not(.catalogCardTop),
      .catalogView-list .catalogPublicCard > p,
      .catalogView-list .catalogPrice {
        grid-column: 2;
      }

      .catalogView-list .catalogCardActions {
        grid-column: 3;
        grid-row: 1 / -1;
        width: 155px;
        flex-direction: column;
        align-self: center;
      }

      .catalogViewSwitch {
        display: inline-flex;
        gap: 4px;
        padding: 4px;
        border: 1px solid rgba(55, 163, 255, 0.28);
        border-radius: 8px;
        background: rgba(3, 13, 26, 0.72);
      }

      .catalogViewSwitch a {
        display: inline-flex;
        min-height: 38px;
        align-items: center;
        gap: 6px;
        padding: 0 10px;
        border-radius: 6px;
        color: #9ec1df;
        font-size: 12px;
        font-weight: 800;
      }

      .catalogViewSwitch a.active {
        background: rgba(34, 211, 238, 0.15);
        color: #67e8f9;
      }

      .catalogPublicCard {
        align-content: start;
        gap: 11px;
      }

      .catalogPublicCard:hover {
        border-color: rgba(34, 211, 238, 0.48);
        background: rgba(9, 26, 45, 0.94);
      }

      .catalogPublicCard h3 {
        margin: 3px 0 0;
        min-height: 2.5em;
        font-size: 18px;
        line-height: 1.25;
        display: -webkit-box;
        overflow: hidden;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 2;
      }

      .catalogTrustRow {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }

      .catalogTrustRow span {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        min-height: 28px;
        padding: 5px 8px;
        border: 1px solid rgba(34, 211, 238, 0.24);
        border-radius: 999px;
        background: rgba(34, 211, 238, 0.06);
        color: #a9cce5;
        font-size: 10px;
        font-weight: 700;
      }

      .catalogCardActions {
        align-self: end;
        margin-top: auto;
      }

      .catalogCardActions > * {
        flex: 1;
        white-space: nowrap;
      }

      .catalogEmptyState {
        display: grid;
        justify-items: center;
        gap: 10px;
        padding: 34px 20px;
        text-align: center;
      }

      .catalogEmptyState h3,
      .catalogEmptyState p {
        margin: 0;
      }

      .catalogEmptyState p {
        max-width: 620px;
        color: #9ec1df;
        line-height: 1.55;
      }

      @media (max-width: 820px) {
        html,
        body {
          overflow-x: clip;
        }

        .catalogFilterShell {
          display: grid;
          gap: 8px;
          position: sticky;
          z-index: 8;
          /* Menempel di bawah header; tingginya diukur KatalogDynamics karena berbeda antara pembeli dan staf. */
          top: calc(var(--catalog-header-h, 93px) + 6px);
        }

        .catalogMobileSearchBar {
          display: flex;
          align-items: center;
          gap: 9px;
          min-height: 48px;
          padding: 0 14px;
          border: 1px solid rgba(34, 211, 238, 0.44);
          border-radius: 9px;
          background: rgba(5, 14, 27, 0.96);
          color: #9ec1df;
          box-shadow: 0 12px 30px rgba(0, 0, 0, 0.28);
        }

        .catalogMobileSearchBar input {
          flex: 1;
          min-width: 0;
          height: 40px;
          border: 0;
          background: transparent;
          color: #eef8ff;
          font-size: 15px;
          outline: none;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .catalogMobileSearchBar button {
          display: grid;
          width: 40px;
          height: 40px;
          flex-shrink: 0;
          place-items: center;
          border: 0;
          border-radius: 8px;
          background: rgba(34, 211, 238, 0.16);
          color: #67e8f9;
        }

        .catalogFilterPanel .catalogSearchField {
          display: none;
        }

        .catalogFilterMobileButton {
          display: flex;
          width: 100%;
          min-height: 48px;
          align-items: center;
          gap: 9px;
          padding: 0 14px;
          border: 1px solid rgba(34, 211, 238, 0.44);
          border-radius: 9px;
          background: rgba(5, 14, 27, 0.96);
          color: #eef8ff;
          box-shadow: 0 12px 30px rgba(0, 0, 0, 0.28);
        }

        .catalogFilterMobileButton span {
          flex: 1;
          text-align: left;
          font-weight: 800;
        }

        .catalogFilterMobileButton strong {
          padding: 5px 8px;
          border-radius: 999px;
          background: rgba(34, 211, 238, 0.14);
          color: #67e8f9;
          font-size: 10px;
        }

        .catalogFilterBackdrop {
          position: fixed;
          z-index: 39;
          inset: 0;
          display: block;
          border: 0;
          background: rgba(1, 6, 15, 0.72);
          opacity: 0;
          pointer-events: none;
          transition: opacity 0.2s ease;
        }

        .catalogFilterDrawer {
          position: fixed;
          z-index: 40;
          top: 0;
          right: 0;
          bottom: 0;
          width: min(92vw, 430px);
          overflow-y: auto;
          background: #071426;
          box-shadow: -20px 0 60px rgba(0, 0, 0, 0.46);
          transform: translateX(105%);
          transition: transform 0.24s ease;
          overscroll-behavior: contain;
        }

        .catalogFilterShell.isOpen .catalogFilterBackdrop {
          opacity: 1;
          pointer-events: auto;
        }

        .catalogFilterShell.isOpen .catalogFilterDrawer {
          transform: translateX(0);
        }

        .catalogFilterDrawerHeader {
          position: sticky;
          z-index: 2;
          top: 0;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          padding: 15px 16px;
          border-bottom: 1px solid rgba(55, 163, 255, 0.24);
          background: rgba(7, 20, 38, 0.96);
          backdrop-filter: blur(16px);
        }

        .catalogFilterDrawerHeader > div {
          display: grid;
          gap: 3px;
        }

        .catalogFilterDrawerHeader span {
          color: #8eabc3;
          font-size: 11px;
        }

        .catalogFilterDrawerHeader button {
          display: grid;
          width: 40px;
          height: 40px;
          place-items: center;
          border: 1px solid rgba(55, 163, 255, 0.28);
          border-radius: 8px;
          background: rgba(8, 22, 39, 0.8);
          color: #eef8ff;
        }

        .catalogFilterPanel {
          grid-template-columns: 1fr;
          padding: 16px;
          border: 0;
          border-radius: 0;
          background: transparent;
          box-shadow: none;
        }

        .catalogSearchField {
          grid-column: auto;
        }

        .catalogFilterActions {
          position: sticky;
          z-index: 2;
          bottom: 0;
          grid-column: auto;
          justify-content: stretch;
          margin: 6px -16px -16px;
          padding: 12px 16px calc(12px + env(safe-area-inset-bottom));
          border-top: 1px solid rgba(55, 163, 255, 0.24);
          background: rgba(7, 20, 38, 0.97);
        }

        .catalogFilterActions .primaryButton,
        .catalogFilterActions .secondaryButton {
          flex: 1;
          min-height: 46px;
        }

        .catalogPublicGrid {
          grid-template-columns: 1fr;
          gap: 14px;
        }

        .catalogView-list .catalogPublicCard {
          display: grid;
          grid-template-columns: 104px minmax(0, 1fr);
          grid-template-rows: auto;
          column-gap: 11px;
        }

        .catalogView-list .catalogImage {
          grid-column: 1;
          grid-row: 1 / span 3;
          min-height: 0;
          height: 104px;
        }

        .catalogView-list .catalogCardTop,
        .catalogView-list .catalogPublicCard > div:not(.catalogCardActions):not(.catalogCardTop),
        .catalogView-list .catalogPublicCard > p,
        .catalogView-list .catalogPrice,
        .catalogView-list .catalogCardActions {
          grid-column: 2;
        }

        .catalogView-list .catalogSpecList,
        .catalogView-list .catalogCardHighlight,
        .catalogView-list .catalogTrustRow {
          display: none;
        }

        .catalogView-list .catalogCardActions {
          grid-row: auto;
          width: 100%;
          flex-direction: row;
        }

        .catalogViewSwitch {
          width: 100%;
        }

        .catalogViewSwitch a {
          flex: 1;
          justify-content: center;
        }

        .catalogPublicCard {
          padding: 14px;
          gap: 10px;
        }

        .catalogPublicCard h3 {
          min-height: 0;
          font-size: 17px;
        }

        .catalogPublicCard p {
          font-size: 14px;
        }

        .miniMetrics span,
        .catalogSpecList span {
          font-size: 13px;
        }

        .catalogTrustRow span {
          min-height: 30px;
          font-size: 11px;
        }

        .catalogCardActions .primaryButton,
        .catalogCardActions .secondaryButton {
          min-height: 46px;
        }

        .catalogFilterMobileButton {
          min-height: 50px;
        }

        .catalogPublicCard.catalogReveal {
          transition: none;
          opacity: 1;
          transform: none;
        }

        .catalogPublicCard .catalogCardShine {
          display: none;
        }

        .catalogPublicCard:hover {
          transform: none;
        }

        .catalogPublicCard:hover .catalogImage,
        .catalogPublicCard:hover .catalogImagePlaceholder {
          transform: none;
        }
      }

      @media (min-width: 821px) and (max-width: 1280px) {
        .catalogFilterPanel {
          grid-template-columns: repeat(3, minmax(0, 1fr));
        }

        .catalogSearchField {
          grid-column: 1 / -1;
        }

        .catalogFilterActions {
          grid-column: 1 / -1;
          justify-content: flex-start;
        }
      }
    ` }} />
  );
}

export default async function KatalogPage({ searchParams }: { searchParams?: Record<string, string | string[] | undefined> }) {
  const [{ wiradesaUnits, kajenUnits, connected }, { catalogFeaturedEnabled }, recentSoldCount, announcement, testimonials, currentUser] = await Promise.all([
    getCatalogPageData(),
    getAppSettings(),
    getRecentSoldUnitsCount(RECENT_SOLD_WINDOW_DAYS),
    getCatalogAnnouncement(),
    getPublishedTestimonials(),
    getCurrentUser()
  ]);
  const filters: CatalogFilters = {
    q: singleParam(searchParams?.q),
    sort: singleParam(searchParams?.sort) || "unit",
    lokasi: singleParam(searchParams?.lokasi) || "semua",
    merek: singleParam(searchParams?.merek),
    processor: singleParam(searchParams?.processor),
    ram: singleParam(searchParams?.ram),
    storage: singleParam(searchParams?.storage),
    windows: singleParam(searchParams?.windows),
    touchscreen: ["ya", "tidak"].includes(singleParam(searchParams?.touchscreen)) ? singleParam(searchParams?.touchscreen) : "",
    harga: ["maks-3", "3-5", "diatas-5"].includes(singleParam(searchParams?.harga)) ? singleParam(searchParams?.harga) : "semua",
    view: ["compact", "list"].includes(singleParam(searchParams?.view)) ? singleParam(searchParams?.view) : "grid"
  };
  const allRawUnits = [...wiradesaUnits, ...kajenUnits];
  const featuredUnits = pickFeaturedUnits(allRawUnits, 4);
  const visibleUnits = sortUnits(filterUnits(allRawUnits, filters), filters.sort);
  // Bila tidak ada yang persis cocok, tampilkan yang paling mendekati (memenuhi sebagian syarat) supaya pembeli tidak buntu.
  const parsedSearch = parseSearchQuery(filters.q);
  const similarUnits = filters.q && visibleUnits.length === 0
    ? filterUnits(allRawUnits, { ...filters, q: "" })
        .map((unit) => ({ unit, match: queryMatch(unit, parsedSearch) }))
        .filter((entry) => entry.match.total > 0 && entry.match.hit > 0)
        .sort((a, b) => b.match.hit / b.match.total - a.match.hit / a.match.total)
        .slice(0, 6)
        .map((entry) => entry.unit)
    : [];
  const searchWaText = encodeURIComponent(
    filters.q
      ? `Assalamu'alaikum FS Comp. Saya mencari laptop: "${filters.q}". Apakah ada atau bisa dicarikan?`
      : "Assalamu'alaikum FS Comp. Saya belum menemukan laptop yang sesuai di katalog."
  );
  const visibleWiradesa = filters.lokasi === "kajen" ? [] : visibleUnits.filter((unit) => unit.stockLocation === "Wiradesa");
  const visibleKajen = filters.lokasi === "wiradesa" ? [] : visibleUnits.filter((unit) => unit.stockLocation === "Kajen");
  const returnTo = catalogHref(filters);
  const filterCount = activeFilterCount(filters);
  const total = wiradesaUnits.length + kajenUnits.length;
  const isLowStock = total > 0 && total < 15;
  const brandOptions = uniqueSorted(allRawUnits.map((unit) => brandOf(unit.model)));
  const processorOptions = uniqueSorted(allRawUnits.map((unit) => processorFamily(unit.processor)));
  const ramOptions = uniqueSorted(allRawUnits.map((unit) => ramLabel(unit.ram)));
  const storageOptions = uniqueSorted(allRawUnits.map((unit) => storageLabel(unit.ssd)));
  const windowsOptions = uniqueSorted(allRawUnits.map((unit) => unit.windowsVersion));
  const features = [
    ["1", "QC ketat", "Unit dicek sebelum dijual"],
    ["2", "Garansi toko", "Belanja lebih tenang"],
    ["3", "Servis profesional", "Teknisi berpengalaman"],
    ["4", "Stok update", "Data dari Core FS Comp"]
  ];
  const purchaseInfo: [ReactNode, string, string][] = [
    [<Wallet size={16} key="icon" />, "Pembayaran", "Cash atau transfer bank"],
    [<MapPin size={16} key="icon" />, "Ambil di toko", "Wiradesa atau Kajen"],
    [<Truck size={16} key="icon" />, "Bisa dikirim", "COD/ekspedisi luar kota, ongkir tanya admin"],
    [<ShieldCheck size={16} key="icon" />, "Garansi toko", "Hardware 3 minggu, software 3 bulan"]
  ];

  return (
    <section className="pageStack katalogPage dynamicCatalogPage">
      <KatalogDynamics navigationKey={returnTo} />
      <JsonLd data={catalogJsonLd(allRawUnits)} />
      <CatalogPageStyles />
      <div className="catalogLandingHero catalogReveal">
        <div className="catalogHeroCopyPanel dynamicHeroPanel">
          <span className="catalogHeroPill"><CheckCircle2 size={16} /> Katalog Laptop Second FS Comp</span>
          <h1><span>Laptop Second</span> <span>Berkualitas</span> <span>Siap Dipilih</span></h1>
          <p>Cari laptop ready sesuai kebutuhan panjenengan. Data stok mengikuti sistem Core, lengkap dengan spesifikasi, harga, lokasi stok, foto, dan tombol chat admin.</p>
          <span className="catalogHeroPill catalogSocialProofPill"><TrendingUp size={16} /> {STORE_SOLD_CLAIM}</span>
          <div className="buttonRow">
            <a className="primaryButton" href="#produk-ready">Lihat Katalog</a>
            <Link className="secondaryButton" href="/katalog/pc">Katalog PC</Link>
            <Link className="secondaryButton" href="/katalog/rakit-pc">Rakit PC</Link>
            <a className="greenButton" href="https://wa.me/62816660056" target="_blank" rel="noreferrer">Chat Admin</a>
            <a className="secondaryButton" href="https://fscomp.id" target="_blank" rel="noreferrer">fscomp.id</a>
          </div>
        </div>
        <div className="catalogHeroStatsPanel dynamicStatsPanel">
          <div className="catalogHeroStatsGrid">
            {recentSoldCount > 0 ? (
              <div className="catalogStatBox catalogStatSold">
                <strong data-count-target={recentSoldCount}>{recentSoldCount}</strong>
                <span>Laptop terjual, {RECENT_SOLD_WINDOW_LABEL}</span>
              </div>
            ) : (
              <div className="catalogStatBox">
                {isLowStock ? <strong className="catalogStatUrgent">Terbatas</strong> : <strong data-count-target={total}>{total}</strong>}
                <span>Total unit tampil</span>
              </div>
            )}
            <div className="catalogStatBox">
              {isLowStock ? <strong className="catalogStatUrgent">Terbatas</strong> : <strong data-count-target={total}>{total}</strong>}
              <span>Ready stock</span>
            </div>
            <div className="catalogStatBox">
              <strong data-count-target={wiradesaUnits.length}>{wiradesaUnits.length}</strong>
              <span>Wiradesa</span>
            </div>
            <div className="catalogStatBox">
              <strong data-count-target={kajenUnits.length}>{kajenUnits.length}</strong>
              <span>Kajen</span>
            </div>
          </div>
          <p>Harga dan stok mengikuti update dari Core FS Comp. Klik detail unit untuk melihat ringkasan, atau chat admin untuk cek ketersediaan.</p>
        </div>
      </div>

      {announcement.enabled && (announcement.imageUrl || announcement.text) ? (
        <div className={`panel catalogAnnouncementBanner catalogReveal ${announcement.imageUrl && announcement.text ? "catalogAnnouncementBannerSplit" : ""}`}>
          {announcement.imageUrl ? (
            announcement.link ? (
              <a href={announcement.link} target={announcement.link.startsWith("http") ? "_blank" : undefined} rel="noreferrer">
                <img src={announcement.imageUrl} alt={announcement.text || "Pengumuman FS Comp"} />
              </a>
            ) : (
              <img src={announcement.imageUrl} alt={announcement.text || "Pengumuman FS Comp"} />
            )
          ) : null}
          {announcement.text ? (
            announcement.link && !announcement.imageUrl ? (
              <a href={announcement.link} target={announcement.link.startsWith("http") ? "_blank" : undefined} rel="noreferrer">{announcement.text}</a>
            ) : (
              <p>{announcement.text}</p>
            )
          ) : null}
        </div>
      ) : null}

      {catalogFeaturedEnabled && featuredUnits.length > 0 ? (
        <CatalogSection
          title="Unit Rekomendasi Terbaik"
          subtitle="Pilihan Admin"
          units={featuredUnits}
          returnTo={returnTo}
          view="grid"
          icon={<Sparkles size={22} />}
          featured
        />
      ) : null}

      <div className="catalogTicker" aria-hidden="true">
        <div className="catalogTickerTrack">
          {["Laptop second bergaransi", "QC ketat sebelum jual", "Stok Wiradesa dan Kajen", "Chat admin cepat", "Harga update dari Core", "Siap dipakai kerja"].concat(["Laptop second bergaransi", "QC ketat sebelum jual", "Stok Wiradesa dan Kajen", "Chat admin cepat", "Harga update dari Core", "Siap dipakai kerja"]).map((item, index) => (
            <span key={`${item}-${index}`}>{item}</span>
          ))}
        </div>
      </div>

      <div className="catalogFeatureStrip catalogReveal revealDelay1">
        {features.map(([number, title, desc]) => (
          <div className="catalogFeatureItem" key={number}>
            <span>{number}</span>
            <strong>{title}</strong>
            <small>{desc}</small>
          </div>
        ))}
      </div>

      <div className="catalogSectionTitle catalogReveal">
        <p className="eyebrow">Sebelum Order</p>
        <h2>Cara belanja &amp; garansi</h2>
      </div>
      <div className="catalogFeatureStrip catalogReveal revealDelay1">
        {purchaseInfo.map(([icon, title, desc]) => (
          <div className="catalogFeatureItem" key={title}>
            <span>{icon}</span>
            <strong>{title}</strong>
            <small>{desc}</small>
          </div>
        ))}
      </div>

      {testimonials.length > 0 ? (
        <section className="panel catalogTestimonials catalogReveal revealDelay1">
          <div className="panelHeader">
            <div>
              <p className="eyebrow">Kata Mereka</p>
              <h2>Testimoni pembeli FS Comp</h2>
            </div>
            <MessageSquareQuote size={22} />
          </div>
          <div className="catalogTestimonialGrid">
            {testimonials.map((testimonial) => (
              <div className="catalogTestimonialCard" key={testimonial.id}>
                <span className="catalogTestimonialStars">{"★".repeat(testimonial.rating)}{"☆".repeat(5 - testimonial.rating)}</span>
                <p>&ldquo;{testimonial.quote}&rdquo;</p>
                <strong>{testimonial.buyerName}</strong>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {!connected ? (
        <div className="infoBox dangerInfo">Katalog belum tersambung ke database production.</div>
      ) : null}

      <div className="catalogSectionTitle catalogReveal" id="produk-ready">
        <p className="eyebrow">Produk Ready</p>
        <h2>Pilih laptop sesuai kebutuhan panjenengan</h2>
        <p className="catalogPcHint" style={{ margin: "6px 0 0", fontSize: 14, color: "var(--muted)" }}>
          Butuh PC atau monitor juga? <Link href="/katalog/pc" style={{ color: "var(--blue)", fontWeight: 700 }}>Lihat katalog PC</Link>
        </p>
      </div>

      <CatalogFilterShell
        activeCount={filterCount}
        mobileSearch={
          <form className="catalogMobileSearchBar" action="/katalog#produk-ready" role="search">
            <Search size={17} />
            <input type="search" name="q" defaultValue={filters.q} placeholder="Cari laptop..." aria-label="Cari produk" />
            {filters.sort !== "unit" ? <input type="hidden" name="sort" value={filters.sort} /> : null}
            {filters.lokasi !== "semua" ? <input type="hidden" name="lokasi" value={filters.lokasi} /> : null}
            {filters.merek ? <input type="hidden" name="merek" value={filters.merek} /> : null}
            {filters.processor ? <input type="hidden" name="processor" value={filters.processor} /> : null}
            {filters.ram ? <input type="hidden" name="ram" value={filters.ram} /> : null}
            {filters.storage ? <input type="hidden" name="storage" value={filters.storage} /> : null}
            {filters.windows ? <input type="hidden" name="windows" value={filters.windows} /> : null}
            {filters.touchscreen ? <input type="hidden" name="touchscreen" value={filters.touchscreen} /> : null}
            {filters.harga !== "semua" ? <input type="hidden" name="harga" value={filters.harga} /> : null}
            {filters.view !== "grid" ? <input type="hidden" name="view" value={filters.view} /> : null}
            <button type="submit" aria-label="Cari produk"><Search size={16} /></button>
          </form>
        }
      >
        <form className="catalogFilterPanel catalogReveal revealDelay1" action="/katalog#produk-ready">
        <label className="catalogSearchField">
          <span><Search size={17} /> Cari unit, model, processor, spek</span>
          <input name="q" defaultValue={filters.q} placeholder="Contoh: T480, i5 gen 8, 16GB, Dell, Kajen" />
        </label>
        <label>
          Lokasi
          <select name="lokasi" defaultValue={filters.lokasi}>
            <option value="semua">Semua lokasi</option>
            <option value="wiradesa">Wiradesa</option>
            <option value="kajen">Kajen</option>
          </select>
        </label>
        <label>
          Merek
          <select name="merek" defaultValue={filters.merek}>
            <option value="">Semua merek</option>
            {brandOptions.map((brand) => <option value={brand} key={brand}>{brand}</option>)}
          </select>
        </label>
        <label>
          Processor
          <select name="processor" defaultValue={filters.processor}>
            <option value="">Semua processor</option>
            {processorOptions.map((processor) => <option value={processor} key={processor}>{processor}</option>)}
          </select>
        </label>
        <label>
          RAM
          <select name="ram" defaultValue={filters.ram}>
            <option value="">Semua RAM</option>
            {ramOptions.map((ram) => <option value={ram} key={ram}>{ram}</option>)}
          </select>
        </label>
        <label>
          SSD
          <select name="storage" defaultValue={filters.storage}>
            <option value="">Semua SSD</option>
            {storageOptions.map((storage) => <option value={storage} key={storage}>{storage}</option>)}
          </select>
        </label>
        <label>
          Windows
          <select name="windows" defaultValue={filters.windows}>
            <option value="">Semua Windows</option>
            {windowsOptions.map((windows) => <option value={windows} key={windows}>{windows}</option>)}
          </select>
        </label>
        <label>
          Touchscreen
          <select name="touchscreen" defaultValue={filters.touchscreen}>
            <option value="">Semua</option>
            <option value="ya">Touchscreen</option>
            <option value="tidak">Non-touchscreen</option>
          </select>
        </label>
        <label>
          Harga
          <select name="harga" defaultValue={filters.harga}>
            <option value="semua">Semua harga</option>
            <option value="maks-3">Sampai Rp3 juta</option>
            <option value="3-5">Rp3-5 juta</option>
            <option value="diatas-5">Di atas Rp5 juta</option>
          </select>
        </label>
        <label>
          Urutkan
          <select name="sort" defaultValue={filters.sort}>
            <option value="unit">Nomor unit</option>
            <option value="harga-termurah">Harga termurah</option>
            <option value="harga-tertinggi">Harga tertinggi</option>
            <option value="ram-terbesar">RAM terbesar</option>
            <option value="ssd-terbesar">SSD terbesar</option>
            <option value="nama">Nama/model</option>
          </select>
        </label>
        <label>
          Tampilan
          <select name="view" defaultValue={filters.view}>
            <option value="grid">Grid nyaman</option>
            <option value="compact">Grid ringkas</option>
            <option value="list">Daftar</option>
          </select>
        </label>
        <div className="catalogFilterActions">
          <button className="primaryButton" type="submit"><SlidersHorizontal size={16} /> Terapkan</button>
          <Link className="secondaryButton" href="/katalog#produk-ready">Reset</Link>
        </div>
        </form>
      </CatalogFilterShell>

      <div className="catalogResultBar catalogReveal revealDelay1">
        <div className="catalogResultCount">
          <strong>{visibleUnits.length}</strong>
          <span>dari {total} unit ready<span className="catalogResultNote"> ditampilkan dalam satu halaman</span></span>
        </div>
        <div className="catalogShareBox">
          {currentUser ? <CopyWaButton text={catalogShareText(visibleUnits, filters, returnTo)} disabled={visibleUnits.length === 0} label="Copy list WA" /> : null}
          <small>Filter: {activeFilterText(filters)} | Urutan: {sortLabel(filters.sort)}</small>
        </div>
        <nav className="catalogViewSwitch" aria-label="Pilihan tampilan katalog">
          <Link className={filters.view === "grid" ? "active" : ""} href={catalogHref(filters, { view: "grid" })} title="Grid nyaman"><LayoutGrid size={16} /> Grid</Link>
          <Link className={filters.view === "compact" ? "active" : ""} href={catalogHref(filters, { view: "compact" })} title="Grid ringkas"><Grid2X2 size={16} /> Ringkas</Link>
          <Link className={filters.view === "list" ? "active" : ""} href={catalogHref(filters, { view: "list" })} title="Daftar"><List size={16} /> Daftar</Link>
        </nav>
      </div>

      {visibleUnits.length === 0 ? (
        <div className="panel catalogEmptyState">
          <Search size={28} />
          <h3>{filters.q ? `Belum ada laptop untuk "${filters.q}"` : "Belum menemukan laptop yang cocok"}</h3>
          <p>{filters.q ? "Kami bisa carikan. Kirim pencarian Anda ke admin, atau lihat yang paling mendekati di bawah." : "Coba hapus beberapa filter, lihat semua unit ready, atau tanyakan kebutuhan langsung ke admin."}</p>
          <div className="buttonRow">
            <a className="greenButton" href={`https://wa.me/62816660056?text=${searchWaText}`} target="_blank" rel="noreferrer"><MessageCircle size={17} /> {filters.q ? "Carikan lewat WhatsApp" : "Tanya Admin"}</a>
            <Link className="secondaryButton" href="/katalog#produk-ready">Lihat Semua Laptop</Link>
          </div>
        </div>
      ) : null}
      {similarUnits.length > 0 ? <CatalogSection title="Paling mendekati pencarian Anda" subtitle="Belum persis, tapi mirip" units={similarUnits} returnTo={returnTo} view={filters.view} /> : null}
      {visibleWiradesa.length > 0 ? <CatalogSection title="Stok Wiradesa" subtitle="Lokasi utama" units={visibleWiradesa} returnTo={returnTo} view={filters.view} /> : null}
      {visibleKajen.length > 0 ? <CatalogSection title="Stok Kajen" subtitle="Lokasi secondary" units={visibleKajen} returnTo={returnTo} view={filters.view} /> : null}
    </section>
  );
}
