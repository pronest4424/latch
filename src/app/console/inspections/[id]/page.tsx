import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/console-shell";
import { AuthorityGraph } from "@/components/survey/authority-graph";
import { BadgeEmbed } from "@/components/survey/badge-embed";
import { FindingsList } from "@/components/survey/findings-list";
import { HeyBuilderCard } from "@/components/survey/hey-card";
import { MigrationPlanPanel } from "@/components/survey/migration-plan";
import { PlanSteps, RecipeList, RiskList } from "@/components/survey/plan-view";
import { ReportActions } from "@/components/survey/report-actions";
import { ScoreRuler } from "@/components/survey/score-ruler";
import { Hex, Mark, Panel } from "@/components/ui";
import { BRAND } from "@/lib/brand";
import { isLive } from "@/lib/deployments";
import { CHAINS, explorer } from "@/lib/latch/chains";
import { buildPlan, trimEth } from "@/lib/plan";
import { backendJson, backendOrigin } from "@/lib/server/backend";
import { getInspection, type StoredInspection } from "@/lib/server/inspections";
import { cache } from "react";
import type { AuthorityNode } from "@/lib/inspect/inspect";
import { formatUnits } from "viem";

export const dynamic = "force-dynamic";

// From the local database, or from the backend's API when this deployment is only the front end.
const loadInspection = cache(async (id: string): Promise<StoredInspection | null> =>
  backendOrigin() ? backendJson<StoredInspection>(`/api/inspections/${encodeURIComponent(id)}`) : getInspection(id),
);

export async function generateMetadata({ params }: PageProps<"/console/inspections/[id]">): Promise<Metadata> {
  const { id } = await params;
  const r = await loadInspection(id);
  return r ? { title: `Authority report ${r.target.slice(0, 10)}…`, description: r.summary } : { title: "Report not found" };
}

export default async function ReportPage({ params }: PageProps<"/console/inspections/[id]">) {
  const { id } = await params;
  const r = await loadInspection(id);
  if (!r) notFound();
  const plan = buildPlan(r, { live: isLive(r.network) });
  const target = r.nodes.find((n) => n.address === r.target);
  const ecdsa = r.nodes.filter((n) => n.kind === "eoa");
  const exposed = ecdsa.filter((n) => n.exposure === "ecdsa-exposed");
  const pq = r.nodes.filter((n) => n.exposure === "pq");
  const when = new Date(r.checkedAt);
  // Ownership can be handed over only by a contract that is not already a Latch contract.
  // A Safe behind a Latch guard already needs a post-quantum co-signature.
  const migratable = target ? target.kind !== "eoa" && !target.kind.startsWith("latch-") && target.exposure !== "pq" : true;
  const controllerInGraph = r.nodes.find((n) => n.kind === "latch-controller")?.address;

  return (
    <>
      <PageTitle
        title="Authority report"
        lede={
          <>
            Who can change <Hex value={r.target} chars={8} href={explorer(r.network, "address", r.target)} /> on {CHAINS[r.network].name}, and with
            which keys.
          </>
        }
        actions={<ReportActions address={r.target} network={r.network} />}
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <Panel title="Exposure score" note={`Block ${r.block}, ${when.toUTCString().replace(" GMT", " UTC")}`}>
          <ScoreRuler score={r.score} />
          <p className="mt-3 max-w-2xl">{r.summary}</p>
          <p className="mt-2 text-sm text-paper-dim">
            The score counts ECDSA keys at the bottom of the graph, how many already published their public key, whether a key can upgrade the code,
            and whether value sits here. It is our heuristic, not a probability.
          </p>
        </Panel>
        <Panel title="At a glance">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            <div>
              <dt className="text-paper-dim">ECDSA keys</dt>
              <dd className="display text-2xl text-sodium tabular-nums">{ecdsa.length}</dd>
            </div>
            <div>
              <dt className="text-paper-dim">Public key on-chain</dt>
              <dd className="display text-2xl text-sodium tabular-nums">{exposed.length}</dd>
            </div>
            <div>
              <dt className="text-paper-dim">Post-quantum keys</dt>
              <dd className="display text-2xl tabular-nums">{pq.length}</dd>
            </div>
            <div>
              <dt className="text-paper-dim">Network</dt>
              <dd>
                {r.network} ({r.chainId})
              </dd>
            </div>
            {target && (
              <div className="col-span-2">
                <dt className="text-paper-dim">Target</dt>
                <dd>
                  {target.label}
                  {target.balanceWei && BigInt(target.balanceWei) > BigInt(0) ? `, holds ${trimEth(BigInt(target.balanceWei))} ETH` : ""}
                </dd>
              </div>
            )}
            {r.meta && (
              <div className="col-span-2">
                <dt className="text-paper-dim">Code</dt>
                <dd>
                  {r.meta.codeSize.toLocaleString("en-US")} bytes
                  {r.meta.implementation && (
                    <>
                      , logic at <Hex value={r.meta.implementation} chars={4} href={explorer(r.network, "address", r.meta.implementation)} />
                    </>
                  )}
                  {r.meta.paused !== undefined && <>, {r.meta.paused ? "paused" : "pausable"}</>}
                </dd>
              </div>
            )}
            {r.meta?.token && (
              <div className="col-span-2">
                <dt className="text-paper-dim">Token</dt>
                <dd>
                  {r.meta.token.name ?? "Unnamed"} ({r.meta.token.symbol}),{" "}
                  {r.meta.token.totalSupply && r.meta.token.decimals != null
                    ? `${Number(formatUnits(BigInt(r.meta.token.totalSupply), r.meta.token.decimals)).toLocaleString("en-US", { maximumFractionDigits: 2 })} supply`
                    : ""}
                </dd>
              </div>
            )}
          </dl>
        </Panel>
      </div>

      <Panel title="Authority graph" note="Authority flows right, into the target" className="mt-6">
        {r.edges.length === 0 && r.nodes.length <= 1 ? (
          <p className="text-paper-dim">
            {target?.kind === "safe" && target.exposure === "pq"
              ? "The Safe's owners are not drawn as paths to power: with its Latch guard they cannot act alone. They are listed in its details below."
              : "No owner, admin, role holder or Safe owner could be read for this address."}
          </p>
        ) : (
          <AuthorityGraph r={r} />
        )}
        <h3 className="wide mt-6 mb-2 font-semibold">Every address in the graph</h3>
        <ul className="divide-y divide-line border-y border-line">
          {r.nodes.map((n) => {
            const powers = r.edges.filter((e) => e.from === n.address);
            return (
              <li key={n.address} className="grid gap-1 py-3 md:grid-cols-[260px_1fr] md:gap-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{n.label}</span>
                    {n.kind === "eoa" ? (
                      <Mark tone="ecdsa">{n.exposure === "ecdsa-exposed" ? "Public key on-chain" : "Not yet exposed"}</Mark>
                    ) : n.exposure === "pq" ? (
                      <Mark tone="pq">Post-quantum</Mark>
                    ) : null}
                  </div>
                  <Hex value={n.address} chars={8} href={explorer(r.network, "address", n.address)} />
                </div>
                <div className="text-sm text-paper-dim">
                  {powers.length > 0 && (
                    <p className="text-paper">
                      {powers.map((e) => (e.to === r.target ? e.power : `${e.power} of ${e.to.slice(0, 8)}…`)).join("; ")}
                    </p>
                  )}
                  {n.detail.map((d) => (
                    <p key={d}>{d}</p>
                  ))}
                  {n.secondOpinion && <SecondOpinion n={n} />}
                </div>
              </li>
            );
          })}
        </ul>
      </Panel>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Panel title="Findings">
          <FindingsList findings={r.findings} />
        </Panel>
        <Panel title="Remaining risks after the fix">
          <RiskList risks={plan.risks} />
        </Panel>
      </div>

      {r.network === "mainnet" && <HeyBuilderCard address={r.target} className="mt-6" />}

      <Panel title="How to fix" note="Make a workspace to track these steps" className="mt-6" id="fix">
        <RecipeList plan={plan} />
        <h3 className="wide mt-6 mb-3 font-semibold">Steps</h3>
        <PlanSteps plan={plan} network={r.network} />
      </Panel>

      {migratable && <MigrationPlanPanel target={r.target} network={r.network} suggested={controllerInGraph} />}

      <BadgeEmbed site={BRAND.domain.replace(/\/+$/, "")} address={r.target} network={r.network} reportId={r.id} className="mt-6" />
    </>
  );
}

/** Latch's answer and an optional second opinion side by side (EXPOSURE_PROVIDERS=latch,octio). Data only. */
function SecondOpinion({ n }: { n: AuthorityNode }) {
  const o = n.secondOpinion!;
  const latch = n.exposure === "ecdsa-exposed" ? "exposed" : n.exposure === "ecdsa-hidden" ? "not seen exposed" : "unknown";
  const theirs = o.exposed === true ? "exposed" : o.exposed === false ? "not seen exposed" : o.exposed === "unknown" ? "unknown" : null;
  return (
    <div className="mt-2 border border-line p-2 text-xs">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <span className="font-semibold text-paper">Second opinion</span>
        {o.agreement === "disagree" ? <Mark tone="ecdsa">Sources disagree</Mark> : o.agreement === "agree" ? <Mark tone="muted">Sources agree</Mark> : null}
      </div>
      {o.error ? (
        <p>{o.error}</p>
      ) : (
        <dl className="grid gap-x-3 gap-y-0.5 sm:grid-cols-[auto_1fr]">
          <dt>Latch</dt>
          <dd className="text-paper">{latch}{n.txCount != null ? ` (${n.txCount} transaction${n.txCount === 1 ? "" : "s"} on Robinhood Chain)` : ""}</dd>
          <dt>Octio</dt>
          <dd className="text-paper">
            {theirs}
            {o.confidence != null ? `, ${o.confidence}` : ""}
            {o.balance ? ` · ${o.balance} behind the key` : ""}
          </dd>
          {o.reasons && o.reasons.length > 0 && (
            <>
              <dt>Why</dt>
              <dd>{o.reasons.slice(0, 4).join(" · ")}</dd>
            </>
          )}
        </dl>
      )}
      <p className="mt-1">&ldquo;Not seen exposed&rdquo; only covers what each source reads; it never means safe.</p>
    </div>
  );
}
