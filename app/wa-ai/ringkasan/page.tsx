import Link from "next/link";
import { BarChart3 } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/session";
import { getSafeWaCatalogUnits } from "@/lib/wa-ai-catalog";
import { parseProfile, waLeadSourceLabels } from "@/lib/wa-ai-profile";
import { budgetGap, conversionBySource } from "@/lib/wa-ai-report";

export const dynamic = "force-dynamic";

const periodOptions = [7, 14, 30] as const;

function pct(value: number) {
  return `${Math.round(value * 100)}%`;
}

export default async function WaAiSummaryPage({ searchParams }: { searchParams?: { hari?: string } }) {
  await requireRole(["admin", "sales"]);
  const requested = Number(searchParams?.hari);
  const days = periodOptions.includes(requested as 7 | 14 | 30) ? requested : 7;
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  const [conversations, messageCounts, statusCounts, verifyFailed, unanswered, sales, catalog] = await Promise.all([
    prisma.waConversation.findMany({
      where: { createdAt: { gte: since } },
      select: { createdAt: true, customer: { select: { phone: true, leadSource: true, profile: true } } },
      take: 3000
    }),
    prisma.waMessage.groupBy({ by: ["direction"], where: { createdAt: { gte: since } }, _count: true }),
    prisma.waConversation.groupBy({ by: ["status"], where: { createdAt: { gte: since } }, _count: true }),
    prisma.waAiEventLog.count({ where: { eventType: "WA_REPLY_VERIFY_FAILED", createdAt: { gte: since } } }),
    prisma.waAiUnanswered.findMany({ where: { status: "OPEN" }, orderBy: [{ count: "desc" }], take: 5 }),
    prisma.$queryRaw<Array<{ phone: string | null; soldAt: Date }>>`
      SELECT "buyerPhone" AS phone, "soldAt"
      FROM "Sale"
      WHERE "voidedAt" IS NULL AND "buyerPhone" IS NOT NULL AND "soldAt" >= ${since}`,
    getSafeWaCatalogUnits({ limit: 200 })
  ]);

  const msg = (direction: string) => messageCounts.find((row) => row.direction === direction)?._count ?? 0;
  const status = (name: string) => statusCounts.find((row) => row.status === name)?._count ?? 0;
  const uniqueCustomers = new Set(conversations.map((c) => c.customer.phone)).size;
  const handedOver = status("WAITING_ADMIN") + status("ADMIN_TAKEN");

  const sources = conversionBySource(
    conversations.map((c) => ({ phone: c.customer.phone, source: c.customer.leadSource, firstChatAt: c.createdAt })),
    sales.map((s) => ({ phone: s.phone ?? "", soldAt: s.soldAt }))
  );
  const bought = sources.reduce((sum, row) => sum + row.bought, 0);

  const budgets = conversations
    .map((c) => parseProfile(c.customer.profile).budgetMax)
    .filter((value): value is number => typeof value === "number");
  const gap = budgetGap(budgets, catalog.ok ? catalog.units.map((u) => u.price) : []);

  return (
    <section className="pageStack waAiPage">
      <div className="sectionTitle">
        <div>
          <p className="eyebrow">AI WhatsApp</p>
          <h1>Ringkasan bot</h1>
          <p className="bodyText">
            Chat baru {days} hari terakhir. Pembelian dicocokkan dari nomor WhatsApp pembeli di nota kasir (hanya yang nomornya tercatat).{" "}
            <Link href="/wa-ai">Kembali ke WA AI</Link>
          </p>
        </div>
        <span className="waAiIconBadge"><BarChart3 size={18} /></span>
      </div>

      <div className="buttonRow noMargin">
        {periodOptions.map((option) => (
          <Link key={option} className={option === days ? "primaryButton compactButton" : "secondaryButton compactButton"} href={`/wa-ai/ringkasan?hari=${option}`}>
            {option} hari
          </Link>
        ))}
      </div>

      <section className="statGrid">
        <article className="statCard"><span>Percakapan baru</span><strong>{conversations.length}</strong></article>
        <article className="statCard"><span>Pelanggan unik</span><strong>{uniqueCustomers}</strong></article>
        <article className="statCard"><span>Pesan masuk / dibalas bot</span><strong>{msg("INBOUND")} / {msg("AI_OUTBOUND")}</strong></article>
        <article className="statCard"><span>Diserahkan ke admin</span><strong>{handedOver} ({conversations.length ? pct(handedOver / conversations.length) : "0%"})</strong></article>
        <article className="statCard"><span>Jadi beli (cocok nota)</span><strong>{bought}</strong></article>
        <article className="statCard"><span>Balasan ditahan pemeriksa</span><strong>{verifyFailed}</strong></article>
      </section>

      <section className="panel">
        <h2>Asal chat dan jadi beli</h2>
        {sources.length === 0 ? (
          <p className="emptyState">Belum ada percakapan baru di periode ini.</p>
        ) : (
          <table className="dataTable">
            <thead><tr><th>Asal</th><th>Chat</th><th>Jadi beli</th><th>Persen</th></tr></thead>
            <tbody>
              {sources.map((row) => (
                <tr key={row.source}>
                  <td>{waLeadSourceLabels[row.source as keyof typeof waLeadSourceLabels] ?? (row.source === "BELUM_DIKETAHUI" ? "Belum diketahui" : row.source)}</td>
                  <td>{row.chats}</td>
                  <td>{row.bought}</td>
                  <td>{pct(row.rate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="waAiHint">Jika &quot;Belum diketahui&quot; dominan, isi kata &quot;iklan&quot; di pesan otomatis iklan Meta supaya asal chat terbaca.</p>
      </section>

      <section className="panel">
        <h2>Budget yang ditanya vs stok</h2>
        {budgets.length === 0 ? (
          <p className="emptyState">Belum ada pelanggan yang menyebut budget di periode ini.</p>
        ) : (
          <table className="dataTable">
            <thead><tr><th>Budget</th><th>Peminat</th><th>Stok tersedia</th><th></th></tr></thead>
            <tbody>
              {gap.filter((row) => row.demand > 0 || row.stock > 0).map((row) => (
                <tr key={row.bucket.id}>
                  <td>{row.bucket.label}</td>
                  <td>{row.demand}</td>
                  <td>{row.stock}</td>
                  <td>{row.gap ? "Banyak ditanya, stok kurang: pertimbangkan kulak" : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="waAiHint">Stok memakai harga jual unit tersedia di katalog sekarang. Ini bahan pertimbangan, bukan perintah kulak.</p>
      </section>

      <section className="panel">
        <h2>Pertanyaan yang sering tidak terjawab</h2>
        {unanswered.length === 0 ? (
          <p className="emptyState">Tidak ada.</p>
        ) : (
          <ul>
            {unanswered.map((item) => (
              <li key={item.id}>{item.question} · {item.count}x</li>
            ))}
          </ul>
        )}
        <Link href="/wa-ai/pengetahuan">Jawab di Pusat Pengetahuan</Link>
      </section>
    </section>
  );
}
