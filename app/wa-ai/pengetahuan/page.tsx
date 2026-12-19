import Link from "next/link";
import { BookOpen, HelpCircle } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/session";
import { formatDateWib } from "@/lib/inventory";
import { knowledgeCategories, knowledgeCategoryLabel, knowledgeValidity, type WaKnowledgeEntry } from "@/lib/wa-ai-knowledge";
import { FlashNotice } from "../../FlashNotice";
import {
  answerUnansweredAction,
  createKnowledgeAction,
  deleteKnowledgeAction,
  ignoreUnansweredAction,
  setKnowledgeStatusAction,
  updateKnowledgeAction
} from "./actions";

export const dynamic = "force-dynamic";

const messages: Record<string, string> = {
  created: "Pengetahuan baru disimpan dan langsung dipakai bot.",
  updated: "Pengetahuan diperbarui.",
  activated: "Pengetahuan diaktifkan.",
  drafted: "Pengetahuan dijadikan draf: bot tidak memakainya.",
  deleted: "Pengetahuan dihapus.",
  answered: "Jawaban disimpan sebagai pengetahuan aktif. Pertanyaan serupa berikutnya dijawab bot.",
  ignored: "Pertanyaan diabaikan."
};

const errors: Record<string, string> = {
  "invalid-input": "Isian belum valid (judul 3-80 huruf, jawaban 3-1200 huruf, tanggal akhir tidak boleh sebelum tanggal mulai).",
  "not-found": "Data tidak ditemukan."
};

/** Tanggal (Date) -> "YYYY-MM-DD" menurut WIB untuk <input type="date">. */
function wibInput(date: Date | null) {
  return date ? new Date(date.getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10) : "";
}

type FieldDefaults = {
  title?: string;
  category?: string;
  answer?: string;
  triggers?: string;
  validFrom?: Date | null;
  validUntil?: Date | null;
};

function KnowledgeFields({ defaults = {}, idPrefix }: { defaults?: FieldDefaults; idPrefix: string }) {
  return (
    <>
      <label htmlFor={`${idPrefix}-title`}>Judul singkat</label>
      <input id={`${idPrefix}-title`} name="title" defaultValue={defaults.title ?? ""} minLength={3} maxLength={80} required />

      <label htmlFor={`${idPrefix}-category`}>Kategori</label>
      <select id={`${idPrefix}-category`} name="category" defaultValue={defaults.category ?? "LAIN"}>
        {knowledgeCategories.map((category) => (
          <option key={category.id} value={category.id}>{category.label}</option>
        ))}
      </select>

      <label htmlFor={`${idPrefix}-answer`}>Jawaban resmi (yang boleh disebut bot)</label>
      <textarea id={`${idPrefix}-answer`} name="answer" defaultValue={defaults.answer ?? ""} rows={4} minLength={3} maxLength={1200} required />

      <label htmlFor={`${idPrefix}-triggers`}>Kata pemicu (opsional, pisahkan dengan koma)</label>
      <input id={`${idPrefix}-triggers`} name="triggers" defaultValue={defaults.triggers ?? ""} maxLength={400} placeholder="mis. cod, bayar di tempat, kirim" />

      <div className="buttonRow noMargin">
        <label className="inlineCheck">
          Berlaku mulai
          <input name="validFrom" type="date" defaultValue={wibInput(defaults.validFrom ?? null)} />
        </label>
        <label className="inlineCheck">
          sampai
          <input name="validUntil" type="date" defaultValue={wibInput(defaults.validUntil ?? null)} />
        </label>
      </div>
    </>
  );
}

export default async function WaAiKnowledgePage({ searchParams }: { searchParams?: { success?: string; error?: string } }) {
  await requireRole(["admin", "sales"]);
  const now = new Date();

  const [entries, unanswered] = await Promise.all([
    prisma.waAiKnowledge.findMany({ orderBy: [{ category: "asc" }, { title: "asc" }], take: 500 }),
    prisma.waAiUnanswered.findMany({ where: { status: "OPEN" }, orderBy: [{ count: "desc" }, { lastAskedAt: "desc" }], take: 50 })
  ]);

  const activeCount = entries.filter((e) => knowledgeValidity(e as WaKnowledgeEntry, now) === "AKTIF").length;
  const message = (searchParams?.success && messages[searchParams.success]) || (searchParams?.error && errors[searchParams.error]) || "";

  const grouped = knowledgeCategories
    .map((category) => ({ category, items: entries.filter((e) => e.category === category.id) }))
    .concat([{ category: { id: "LAIN", label: "Lainnya", priority: 99 } as never, items: entries.filter((e) => !knowledgeCategories.some((c) => c.id === e.category)) }])
    .filter((group) => group.items.length > 0);

  return (
    <section className="pageStack waAiPage">
      <div className="sectionTitle">
        <div>
          <p className="eyebrow">AI WhatsApp</p>
          <h1>Pusat Pengetahuan bot</h1>
          <p className="bodyText">
            Fakta resmi toko yang boleh disebut bot. Harga dan stok unit tetap dari katalog, bukan dari sini.{" "}
            <Link href="/wa-ai">Kembali ke WA AI</Link>
          </p>
        </div>
        <span className="waAiIconBadge"><BookOpen size={18} /></span>
      </div>

      <section className="statGrid">
        <article className="statCard"><BookOpen size={19} /><span>Aktif dipakai bot</span><strong>{activeCount}</strong></article>
        <article className="statCard"><BookOpen size={19} /><span>Draf / tidak berlaku</span><strong>{entries.length - activeCount}</strong></article>
        <article className="statCard"><HelpCircle size={19} /><span>Belum terjawab</span><strong>{unanswered.length}</strong></article>
      </section>

      <FlashNotice message={message} tone={searchParams?.error ? "error" : "success"} queryKeys={["error", "success"]} />

      <section className="panel">
        <h2>Belum terjawab</h2>
        <p className="waAiHint">
          Pertanyaan fakta toko yang bot tidak tahu jawabannya (bot menjawab &quot;dicek admin dulu&quot;). Tulis jawabannya sekali, lalu bot menjawab pertanyaan serupa sendiri.
        </p>
        {unanswered.length === 0 ? (
          <p className="emptyState">Belum ada. Pertanyaan yang tidak bisa dijawab bot akan muncul di sini.</p>
        ) : (
          unanswered.map((item) => (
            <details className="panelSubsection" key={item.id}>
              <summary>
                <strong>{item.question}</strong> · ditanya {item.count}x · terakhir {formatDateWib(item.lastAskedAt)}
              </summary>
              <form action={answerUnansweredAction.bind(null, item.id)} className="formGrid">
                <KnowledgeFields idPrefix={`u-${item.id}`} defaults={{ title: item.question.slice(0, 80), category: "LAIN" }} />
                <div className="buttonRow noMargin">
                  <button className="primaryButton compactButton" type="submit">Jawab &amp; simpan</button>
                </div>
              </form>
              <form action={ignoreUnansweredAction.bind(null, item.id)} className="buttonRow noMargin">
                <button className="secondaryButton compactButton" type="submit">Abaikan pertanyaan ini</button>
              </form>
            </details>
          ))
        )}
      </section>

      <section className="panel">
        <h2>Tambah pengetahuan</h2>
        <form action={createKnowledgeAction} className="formGrid">
          <KnowledgeFields idPrefix="new" />
          <p className="waAiHint">
            Promo atau info sementara: isi tanggal berlaku, setelah lewat bot otomatis berhenti memakainya. Kata pemicu membantu bot memilih entri yang relevan lebih dulu.
          </p>
          <div className="buttonRow noMargin">
            <button className="primaryButton compactButton" type="submit">Simpan &amp; aktifkan</button>
          </div>
        </form>
      </section>

      <section className="panel">
        <h2>Isi pengetahuan ({entries.length})</h2>
        {entries.length === 0 ? (
          <p className="emptyState">
            Belum ada entri. Info dasar di kotak &quot;Info Toko&quot; pada halaman WA AI tetap dipakai bot. Tambahkan di sini untuk hal yang lebih rinci: cara bayar, kirim, retur, promo.
          </p>
        ) : (
          grouped.map(({ category, items }) => (
            <div className="panelSubsection" key={category.id}>
              <h3>{knowledgeCategoryLabel(category.id)}</h3>
              {items.map((entry) => {
                const validity = knowledgeValidity(entry as WaKnowledgeEntry, now);
                const tone = validity === "AKTIF" ? "green" : validity === "BERAKHIR" ? "red" : "amber";
                const label = { AKTIF: "Aktif", DRAF: "Draf", BELUM_MULAI: "Belum mulai", BERAKHIR: "Berakhir" }[validity];
                return (
                  <article className="panelSubsection" key={entry.id}>
                    <p>
                      <strong>{entry.title}</strong> <span className={`statusPill ${tone}`}>{label}</span>
                      {entry.validUntil ? <span className="waAiHint"> · sampai {formatDateWib(entry.validUntil)}</span> : null}
                    </p>
                    <p className="bodyText">{entry.answer}</p>
                    {entry.triggers.length > 0 ? <p className="waAiHint">Pemicu: {entry.triggers.join(", ")}</p> : null}
                    <details>
                      <summary>Ubah</summary>
                      <form action={updateKnowledgeAction.bind(null, entry.id)} className="formGrid">
                        <KnowledgeFields
                          idPrefix={`e-${entry.id}`}
                          defaults={{
                            title: entry.title,
                            category: entry.category,
                            answer: entry.answer,
                            triggers: entry.triggers.join(", "),
                            validFrom: entry.validFrom,
                            validUntil: entry.validUntil
                          }}
                        />
                        <input type="hidden" name="status" value={entry.status} />
                        <div className="buttonRow noMargin">
                          <button className="secondaryButton compactButton" type="submit">Simpan perubahan</button>
                        </div>
                      </form>
                    </details>
                    <div className="buttonRow noMargin">
                      <form action={setKnowledgeStatusAction.bind(null, entry.id, entry.status === "ACTIVE" ? "DRAFT" : "ACTIVE")}>
                        <button className="secondaryButton compactButton" type="submit">
                          {entry.status === "ACTIVE" ? "Jadikan draf" : "Aktifkan"}
                        </button>
                      </form>
                      <details>
                        <summary>Hapus...</summary>
                        <form action={deleteKnowledgeAction.bind(null, entry.id)}>
                          <button className="dangerButton compactButton" type="submit">Ya, hapus permanen</button>
                        </form>
                      </details>
                    </div>
                  </article>
                );
              })}
            </div>
          ))
        )}
      </section>
    </section>
  );
}
