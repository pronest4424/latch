import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/console-shell";
import { StarButton } from "@/components/survey/chain-list";
import { LADDER, Ladder, PATH_LABEL, ReadinessMark, ladderIndex } from "@/components/survey/readiness-ladder";
import { Panel } from "@/components/ui";
import { readiness } from "@/lib/readiness";

export function generateStaticParams() {
  return readiness().chains.map((c) => ({ id: c.id }));
}

export async function generateMetadata({ params }: PageProps<"/console/chains/[id]">): Promise<Metadata> {
  const { id } = await params;
  const c = readiness().chains.find((x) => x.id === id);
  return { title: c ? `${c.name} readiness` : "Chain not found" };
}

const host = (u: string) => {
  try {
    const x = new URL(u);
    return x.hostname.replace(/^www\./, "") + (x.pathname.length > 1 ? x.pathname.replace(/\/$/, "") : "");
  } catch {
    return u;
  }
};

export default async function ChainPage({ params }: PageProps<"/console/chains/[id]">) {
  const { id } = await params;
  const r = readiness();
  const c = r.chains.find((x) => x.id === id);
  if (!c) notFound();
  const at = ladderIndex(c.status);
  return (
    <>
      <Link href="/console/chains" className="mb-4 inline-block text-sm text-paper-dim underline-offset-4 hover:text-paper hover:underline">
        All chains
      </Link>
      <PageTitle title={c.name} lede={c.statusNote} actions={<StarButton id={c.id} name={c.name} />} />

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <Panel title="Status" note={<ReadinessMark status={c.status} />}>
          <ol className="grid gap-3 sm:grid-cols-4">
            {LADDER.map((l, i) => (
              <li key={l.key} className={i === at ? "border border-paper p-3" : "border border-line p-3 opacity-75"} aria-current={i === at ? "step" : undefined}>
                <Ladder status={l.key} className="text-paper" />
                <div className="mt-2 font-semibold">{l.label}</div>
                <div className="text-xs text-paper-dim">{l.text}</div>
              </li>
            ))}
          </ol>
        </Panel>
        <Panel title="Signatures">
          <dl className="space-y-3 text-sm">
            <div>
              <dt className="text-paper-dim">Accounts</dt>
              <dd>{c.accountSig}</dd>
            </div>
            <div>
              <dt className="text-paper-dim">Consensus</dt>
              <dd>{c.consensusSig}</dd>
            </div>
            {c.chainId != null && (
              <div>
                <dt className="text-paper-dim">Chain id</dt>
                <dd className="tabular-nums">{c.chainId}</dd>
              </div>
            )}
          </dl>
        </Panel>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Panel title="Path for users today" note={PATH_LABEL[c.pqUserPath.value] ?? c.pqUserPath.value}>
          <p>{c.pqUserPath.note}</p>
          {c.pqUserPath.url && (
            <a href={c.pqUserPath.url} target="_blank" rel="noreferrer" className="hex mt-2 inline-block text-paper-dim underline underline-offset-4 hover:text-paper">
              {host(c.pqUserPath.url)}
            </a>
          )}
        </Panel>
        <Panel title="Exposure">
          <p>{c.exposure}</p>
        </Panel>
      </div>

      <Panel title="Roadmap" note={`${c.roadmap.length} item${c.roadmap.length === 1 ? "" : "s"}`} className="mt-6">
        {c.roadmap.length ? (
          <ul className="divide-y divide-line border-y border-line">
            {c.roadmap.map((m) => (
              <li key={m.title + m.url} className="grid gap-1 py-3 sm:grid-cols-[1fr_auto] sm:gap-4">
                <a href={m.url} target="_blank" rel="noreferrer" className="font-semibold underline decoration-line-strong underline-offset-4 hover:decoration-paper">
                  {m.title}
                </a>
                <span className="text-sm text-paper-dim">
                  {m.status}
                  {m.date ? `, ${m.date}` : ""}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-paper-dim">No public roadmap item found.</p>
        )}
      </Panel>

      <Panel title="Sources" note={r.checkedAt ? `Checked ${r.checkedAt}` : undefined} className="mt-6">
        <ul className="space-y-1.5">
          {c.sources.map((s) => (
            <li key={s}>
              <a href={s} target="_blank" rel="noreferrer" className="hex underline decoration-line-strong underline-offset-4 hover:decoration-paper">
                {host(s)}
              </a>
            </li>
          ))}
        </ul>
      </Panel>
    </>
  );
}
