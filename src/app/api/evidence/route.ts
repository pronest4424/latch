import { createPublicClient, http, type Address } from "viem";
import { evidence } from "@/lib/evidence";
import { deployments } from "@/lib/deployments";
import { CHAINS, rpcUrl, type NetworkName } from "@/lib/latch/chains";
import { rateLimit } from "@/lib/server/rate-limit";
import { signatureChecks } from "@/lib/server/signature-proof";

export const dynamic = "force-dynamic";

type CodeCheck = { network: NetworkName; contract: string; address: Address; codeBytes: number | null; live: boolean; error: string | null };

let cache: { at: number; value: CodeCheck[] } | null = null;

/** eth_getCode for every deployed address in the manifest, cached for 60 s. */
async function codeChecks(): Promise<CodeCheck[]> {
  if (cache && Date.now() - cache.at < 60_000) return cache.value;
  const all = deployments();
  const jobs: Promise<CodeCheck>[] = [];
  for (const network of ["mainnet", "testnet"] as NetworkName[]) {
    const client = createPublicClient({ chain: CHAINS[network], transport: http(rpcUrl(network), { timeout: 8000, retryCount: 0 }) });
    for (const [contract, c] of Object.entries(all[network]?.contracts ?? {})) {
      if (!c) continue;
      jobs.push(
        client
          .getCode({ address: c.address })
          .then((code) => {
            const bytes = code && code !== "0x" ? (code.length - 2) / 2 : 0;
            return { network, contract, address: c.address, codeBytes: bytes, live: bytes > 0, error: null };
          })
          .catch((e: Error) => ({ network, contract, address: c.address, codeBytes: null, live: false, error: e.message.split("\n")[0] })),
      );
    }
  }
  const value = await Promise.all(jobs);
  cache = { at: Date.now(), value };
  return value;
}

/**
 * The evidence report (tests, gas, sizes, limitations) plus the deployment manifest.
 * `?live=1` adds an eth_getCode check of every deployed address, and a fresh ML-DSA-44 and SLH-DSA signature checked
 * by the deployed verifiers with eth_call (a valid one must pass, a one-byte-flipped copy must fail).
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const live = url.searchParams.get("live");
  if (live !== null && live !== "1" && live !== "0") return Response.json({ error: "live must be 1 or 0" }, { status: 400 });
  const body: Record<string, unknown> = { ...evidence(), deployments: deployments() };
  if (live === "1") {
    const limited = rateLimit(req, "evidence-live", 60, 10 * 60_000);
    if (limited) return limited;
    const [checks, sigs] = await Promise.all([codeChecks(), signatureChecks()]);
    body.codeChecks = { checkedAt: new Date(cache?.at ?? Date.now()).toISOString(), results: checks };
    body.signatureChecks = sigs;
  }
  return Response.json(body, { headers: { "cache-control": "no-store" } });
}
