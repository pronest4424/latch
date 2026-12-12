import { getAddress, isAddress } from "viem";
import { buildMigrationPlan, simulatePlan } from "@/lib/inspect/migration";
import { rateLimit } from "@/lib/server/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST { network: "mainnet" | "testnet", target, newOwner, simulate?: boolean }
 * → { plan, simulation }. Reads the chain only; the calldata is for the current holders to send themselves.
 */
export async function POST(req: Request) {
  const limited = rateLimit(req, "migration-plan", 30, 10 * 60_000);
  if (limited) return limited;
  const body = (await req.json().catch(() => null)) as { network?: unknown; target?: unknown; newOwner?: unknown; simulate?: unknown } | null;
  if (!body || typeof body !== "object") return Response.json({ error: "Send a JSON body." }, { status: 400 });
  const network = body.network === "testnet" ? "testnet" : body.network === "mainnet" || body.network == null ? "mainnet" : null;
  if (!network) return Response.json({ error: 'network must be "mainnet" or "testnet".' }, { status: 400 });
  const target = typeof body.target === "string" ? body.target.trim() : "";
  const newOwner = typeof body.newOwner === "string" ? body.newOwner.trim() : "";
  if (!isAddress(target, { strict: false })) return Response.json({ error: "target must be a contract address (0x and 40 hex characters)." }, { status: 400 });
  if (!isAddress(newOwner, { strict: false })) return Response.json({ error: "newOwner must be an address (0x and 40 hex characters)." }, { status: 400 });
  if (getAddress(target) === getAddress(newOwner)) return Response.json({ error: "The new owner cannot be the contract itself." }, { status: 400 });
  if (BigInt(newOwner) === BigInt(0)) return Response.json({ error: "The new owner cannot be address zero." }, { status: 400 });
  if (body.simulate != null && typeof body.simulate !== "boolean") return Response.json({ error: "simulate must be true or false." }, { status: 400 });
  try {
    const plan = await buildMigrationPlan(network, target, newOwner);
    const simulation = body.simulate ? await simulatePlan(network, plan) : null;
    return Response.json({ plan, simulation });
  } catch (e) {
    return Response.json({ error: `Could not read the chain: ${(e as Error).message.split("\n")[0]}` }, { status: 502 });
  }
}
