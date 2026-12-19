import Link from "next/link";
import { FlaskConical } from "lucide-react";
import { requireRole } from "@/lib/session";
import { generateWaAiCatalogReply } from "@/lib/wa-ai-catalog-reply";
import { splitBubbles } from "@/lib/wa-ai-compose";
import { describeProfileForAi, extractProfileSignals, mergeProfile, profileSummaryLine } from "@/lib/wa-ai-profile";
import { resolveWaAiTopic } from "@/lib/wa-ai-policy";

export const dynamic = "force-dynamic";

type Params = { q?: string; budget?: string; model?: string; model2?: string };

/**
 * Coba Bot: menjalankan alur CARI -> TULIS -> PERIKSA untuk satu pesan contoh, TANPA mengirim apa pun
 * ke pelanggan dan tanpa menyimpan percakapan. Dipakai untuk menguji gaya/pengetahuan/model sebelum
 * dilepas, dan membandingkan dua model pada pesan yang sama.
 */
async function runTrial(message: string, modelOverride: string | undefined) {
  const now = new Date();
  const profile = mergeProfile({}, extractProfileSignals(message), now);
  const topic = resolveWaAiTopic(message, null);
  const result = await generateWaAiCatalogReply({
    messages: [{ direction: "INBOUND", body: message }],
    topic,
    now,
    profileText: describeProfileForAi(profile),
    needs: profile,
    modelOverride
  });
  return { profile, topic, result, model: modelOverride || process.env.WA_AI_MODEL || process.env.OPENAI_MODEL || "(belum diatur)" };
}

function TrialResult({ title, trial }: { title: string; trial: Awaited<ReturnType<typeof runTrial>> }) {
  const { result } = trial;
  return (
    <article className="panelSubsection">
      <h3>{title}: <code>{trial.model}</code></h3>
      {!result ? (
        <p className="emptyState">AI tidak menjawab (kunci/model belum diatur, atau error). Bot sungguhan akan menyerahkan ke admin.</p>
      ) : (
        <>
          <p className="waAiHint">
            Topik: {trial.topic} · mode pilihan: {result.mode ?? "-"} · kebutuhan: {profileSummaryLine(trial.profile) || "belum diketahui"} ·
            pemeriksa: {result.verification ? (result.verification.ok ? `lolos${result.verification.retried ? " (setelah tulis ulang)" : ""}` : "DITOLAK, tidak akan dikirim") : "-"}
          </p>
          {result.verification && !result.verification.ok ? (
            <p className="waAiHint">Masalah: {result.verification.problems.join(" ")}</p>
          ) : null}
          {result.picks?.length ? (
            <p className="waAiHint">
              Pilihan sistem: {result.picks.map((p) => `${p.role} (${p.unitId.slice(0, 6)})`).join(", ")}
            </p>
          ) : null}
          <div className="waAiBubbles">
            {splitBubbles(result.reply, result.bubbleMax ?? 3).map((bubble, index) => (
              <p key={index} className="waAiBubble">{bubble}</p>
            ))}
          </div>
        </>
      )}
    </article>
  );
}

export default async function WaAiTrialPage({ searchParams }: { searchParams?: Params }) {
  await requireRole(["admin", "sales"]);
  const q = (searchParams?.q ?? "").trim().slice(0, 600);
  const model = (searchParams?.model ?? "").trim().slice(0, 60) || undefined;
  const model2 = (searchParams?.model2 ?? "").trim().slice(0, 60) || undefined;
  const message = [q, searchParams?.budget ? `budget ${searchParams.budget.trim().slice(0, 20)}` : ""].filter(Boolean).join(" ");

  const trials = message
    ? await Promise.all([runTrial(message, model), ...(model2 ? [runTrial(message, model2)] : [])])
    : [];

  return (
    <section className="pageStack waAiPage">
      <div className="sectionTitle">
        <div>
          <p className="eyebrow">AI WhatsApp</p>
          <h1>Coba Bot</h1>
          <p className="bodyText">
            Ketik pesan pelanggan contoh dan lihat balasan bot. Tidak ada yang dikirim ke WhatsApp dan tidak ada percakapan yang disimpan.{" "}
            <Link href="/wa-ai">Kembali ke WA AI</Link>
          </p>
        </div>
        <span className="waAiIconBadge"><FlaskConical size={18} /></span>
      </div>

      <section className="panel">
        <form method="get" className="formGrid">
          <label htmlFor="q">Pesan pelanggan</label>
          <textarea id="q" name="q" rows={3} maxLength={600} defaultValue={q} placeholder="mis. kak ada laptop buat kuliah desain, budget 5 jt" required />
          <label htmlFor="budget">Budget tambahan (opsional)</label>
          <input id="budget" name="budget" defaultValue={searchParams?.budget ?? ""} maxLength={20} placeholder="mis. 4 jt" />
          <label htmlFor="model">Model (kosong = yang dipakai sekarang)</label>
          <input id="model" name="model" defaultValue={model ?? ""} maxLength={60} />
          <label htmlFor="model2">Bandingkan dengan model lain (opsional)</label>
          <input id="model2" name="model2" defaultValue={model2 ?? ""} maxLength={60} />
          <div className="buttonRow noMargin">
            <button type="submit" className="primaryButton">Coba</button>
          </div>
        </form>
        <p className="waAiHint">Stok yang dipakai adalah stok katalog sungguhan saat ini. Setiap percobaan memanggil AI (biaya kecil).</p>
      </section>

      {trials.length > 0 ? (
        <section className="panel">
          <h2>Hasil</h2>
          {trials.map((trial, index) => (
            <TrialResult key={index} title={trials.length > 1 ? `Model ${index === 0 ? "A" : "B"}` : "Balasan"} trial={trial} />
          ))}
        </section>
      ) : null}
    </section>
  );
}
