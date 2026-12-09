import { getAddress, isAddress, type Address } from "viem";
import { getSession } from "@/lib/server/auth";
import { FREE_LIMITS, PAID_LIMITS, creditBalance, creditsConfig, newRef, refund, spend } from "@/lib/server/credits";
import { runInspection } from "@/lib/server/inspections";
import { rateLimit } from "@/lib/server/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

type Row = { address: Address; ok: boolean; id?: string; score?: number; ecdsaKeys?: number; summary?: string; error?: string };

/** Inspects up to 10 Robinhood Chain mainnet addresses. 1 credit each when credits are on, refunded on failure. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { addresses?: unknown } | null;
  const raw = Array.isArray(body?.addresses) ? body.addresses : typeof body?.addresses === "string" ? body.addresses.split(/[\s,]+/) : null;
  if (!raw) return Response.json({ error: "Send {addresses: [\"0x…\", …]}." }, { status: 400 });
  const cleaned = raw.map((a) => String(a).trim()).filter(Boolean);
  const bad = cleaned.filter((a) => !isAddress(a, { strict: false }));
  if (bad.length) return Response.json({ error: `Not an address: ${bad.slice(0, 3).join(", ")}` }, { status: 400 });
  const addresses = [...new Set(cleaned.map((a) => getAddress(a)))];
  const cfg = creditsConfig();
  const max = cfg.enabled ? PAID_LIMITS.bulk : FREE_LIMITS.bulk;
  if (addresses.length === 0 || addresses.length > max) return Response.json({ error: `Give 1 to ${max} addresses.` }, { status: 400 });

  const s = getSession(req);
  if (cfg.enabled && !s) return Response.json({ error: "Sign in with your wallet first." }, { status: 401 });
  const limited = rateLimit(req, "bulk", cfg.enabled ? 20 : 5, 10 * 60_000);
  if (limited) return limited;

  const batch = newRef("bulk");
  if (cfg.enabled && s) {
    if (creditBalance(s.wallet) < addresses.length) return Response.json({ error: `This needs ${addresses.length} credits; you have ${creditBalance(s.wallet)}.` }, { status: 402 });
    if (!spend(s.wallet, addresses.length, `bulk report, ${addresses.length} address${addresses.length === 1 ? "" : "es"}`, batch))
      return Response.json({ error: "Not enough credits." }, { status: 402 });
  }

  const results: Row[] = new Array(addresses.length);
  let next = 0;
  const worker = async () => {
    while (next < addresses.length) {
      const i = next++;
      try {
        const r = await runInspection("mainnet", addresses[i]);
        results[i] = { address: addresses[i], ok: true, id: r.id, score: r.score, ecdsaKeys: r.nodes.filter((n) => n.kind === "eoa").length, summary: r.summary };
      } catch (e) {
        results[i] = { address: addresses[i], ok: false, error: (e as Error).message.split("\n")[0] };
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);

  const failed = results.filter((r) => !r.ok).length;
  if (cfg.enabled && s && failed) refund(s.wallet, failed, `refund: ${failed} failed inspection${failed === 1 ? "" : "s"}`, `${batch}:refund`);
  return Response.json({
    free: !cfg.enabled,
    network: "mainnet",
    charged: cfg.enabled ? addresses.length - failed : 0,
    refunded: cfg.enabled ? failed : 0,
    balance: cfg.enabled && s ? creditBalance(s.wallet) : null,
    results,
  });
}
