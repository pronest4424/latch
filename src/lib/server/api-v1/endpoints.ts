import "server-only";
// The five v1 endpoints, built on what the site already computes: the authority inspector, its exposure score, the
// migration planner, the badge rule and the watchtower. They only read the chain (watch stores a subscription).
import { getAddress } from "viem";
import { buildMigrationPlan } from "../../inspect/migration";
import type { AuthorityNode, InspectResult } from "../../inspect/inspect";
import { runInspection } from "../inspections";
import { createSubscription } from "../watchtower";
import { ApiError } from "./payments";
import { addressParam, type Ctx, type Result } from "./serve";

async function report(ctx: Ctx): Promise<InspectResult> {
  const address = addressParam(ctx.url.searchParams.get("address"));
  // runInspection reuses a report younger than a minute, so repeated calls in the same block read the chain once.
  return runInspection(ctx.network, address);
}

const node = (n: AuthorityNode) => ({
  address: n.address,
  kind: n.kind,
  label: n.label,
  exposure: n.exposure,
  ...(n.txCount != null ? { txCount: n.txCount } : {}),
});

function powersOf(r: InspectResult, a: string) {
  return r.edges.filter((e) => e.from === a).map((e) => ({ over: e.to, power: e.power }));
}

/** Who holds each kind of power over the target, from the inspector's edges into it. */
function whoCan(r: InspectResult) {
  const into = r.edges.filter((e) => e.to === r.target);
  const pick = (re: RegExp) => [...new Set(into.filter((e) => re.test(e.power)).map((e) => e.from))];
  return {
    upgrade: pick(/upgrade|beacon/i),
    pause: pick(/pause/i),
    mint: pick(/mint/i),
    own: pick(/^owner|pending owner/i),
    admin: pick(/admin|governance|DEFAULT_ADMIN_ROLE|role/i),
  };
}

export async function authority(ctx: Ctx): Promise<Result> {
  const r = await report(ctx);
  const target = r.nodes.find((n) => n.address === r.target);
  const into = r.edges.filter((e) => e.to === r.target);
  const proxyAdmin = into.find((e) => /upgrade \(replace all code\)/.test(e.power))?.from ?? null;
  const holders = r.nodes
    .filter((n) => n.address !== r.target)
    .map((n) => ({
      ...node(n),
      powers: powersOf(r, n.address),
      ...(n.kind === "safe" ? { signers: r.edges.filter((e) => e.to === n.address && e.power === "Safe owner").map((e) => e.from) } : {}),
    }));
  return {
    network: r.network,
    checkedAt: r.checkedAt,
    block: r.block,
    data: {
      address: r.target,
      kind: target?.kind ?? null,
      label: target?.label ?? null,
      upgradeable: !!(r.meta?.implementation || proxyAdmin),
      implementation: r.meta?.implementation ?? null,
      proxyAdmin,
      owner: into.find((e) => /^owner/.test(e.power))?.from ?? null,
      whoCan: whoCan(r),
      holders,
      summary: r.summary,
      reportId: (r as InspectResult & { id?: string }).id ?? null,
    },
  };
}

export async function exposureScore(ctx: Ctx): Promise<Result> {
  const r = await report(ctx);
  const keys = r.nodes.filter((n) => n.kind === "eoa");
  return {
    network: r.network,
    checkedAt: r.checkedAt,
    block: r.block,
    data: {
      address: r.target,
      score: r.score,
      // false when a Safe, timelock or owned contract holds power but its signers could not be listed.
      complete: !r.findings.some((f) => f.title.startsWith("Signers not listed")),
      summary:
        r.score === 0 && !keys.length && !r.findings.some((f) => f.title.startsWith("Signers not listed"))
          ? "No exposure found in what we read."
          : r.summary,
      reasons: r.findings.map((f) => ({ level: f.level, title: f.title, text: f.text })),
      exposedKeys: keys.filter((n) => n.exposure === "ecdsa-exposed").map(node),
      otherEcdsaKeys: keys.filter((n) => n.exposure !== "ecdsa-exposed").map(node),
      postQuantumHolders: r.nodes.filter((n) => n.exposure === "pq").map(node),
    },
  };
}

export async function badge(ctx: Ctx): Promise<Result> {
  const r = await report(ctx);
  const target = r.nodes.find((n) => n.address === r.target);
  const ecdsa = r.nodes.filter((n) => n.kind === "eoa");
  const pq = r.nodes.filter((n) => n.exposure === "pq" && n.address !== r.target);
  const pqReady = target?.kind !== "eoa" && ecdsa.length === 0 && (pq.length > 0 || target?.exposure === "pq");
  return {
    network: r.network,
    checkedAt: r.checkedAt,
    block: r.block,
    data: {
      address: r.target,
      pqReady,
      protectedBy: pq.map((n) => ({ address: n.address, kind: n.kind, label: n.label })),
      ecdsaKeysInControl: ecdsa.length,
      exposureScore: r.score,
      // When it became post-quantum is not measured yet.
      sinceBlock: null,
      badgeSvg: `/badge/${r.target}.svg${ctx.network === "testnet" ? "?network=testnet" : ""}`,
    },
  };
}

export async function migrationPlan(ctx: Ctx): Promise<Result> {
  const target = addressParam(ctx.url.searchParams.get("address"));
  const newOwner = addressParam(ctx.url.searchParams.get("new_owner"), "new_owner");
  if (target === newOwner) throw new ApiError("new_owner cannot be the contract itself.");
  const p = await buildMigrationPlan(ctx.network, target, newOwner);
  const toLatch = p.newOwnerKind.startsWith("latch-");
  return {
    network: p.network,
    checkedAt: p.checkedAt,
    block: p.block,
    data: {
      address: p.target,
      newOwner: p.newOwner,
      newOwnerKind: p.newOwnerKind,
      steps: p.steps.map((s, i) => ({ order: i + 1, ...s })),
      warnings: p.warnings,
      summary: p.summary,
      // Score after every step has run: 0 only when the new owner is a Latch contract and the plan covers every path.
      projectedExposureScore: toLatch && p.warnings.length === 0 ? 0 : null,
      projectionNote: toLatch
        ? p.warnings.length
          ? "Not projected: some authority paths are not covered by this plan (see warnings)."
          : "If every step runs, every authority path this plan covers ends in a post-quantum key."
        : "Not projected: the new owner is not a Latch account or controller.",
    },
  };
}

export async function watch(ctx: Ctx): Promise<Result> {
  const body = (await ctx.req.json().catch(() => null)) as { address?: unknown; webhook_url?: unknown; events?: unknown } | null;
  if (!body) throw new ApiError("Send a JSON body: {address, webhook_url}.");
  const wallet = ctx.charge.wallet;
  if (!wallet) throw new ApiError("Watching needs an owner: use an API key, or pay the call with x402 (the payer owns the subscription).", 401);
  const r = await createSubscription(getAddress(wallet), { network: ctx.network, address: body.address, webhookUrl: body.webhook_url, events: body.events });
  if (!r.ok) throw new ApiError(r.error, r.status);
  return {
    network: ctx.network,
    checkedAt: new Date().toISOString(),
    block: "latest",
    data: {
      subscriptionId: r.subscription.id,
      owner: wallet,
      address: r.subscription.address,
      events: r.subscription.events.length ? r.subscription.events : "all",
      webhookSecret: r.webhookSecret,
      webhookSecretNote: "Shown once. Alerts are signed with it (HMAC-SHA256 of timestamp.body); see /docs/watchtower.",
    },
  };
}
