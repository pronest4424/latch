import "server-only";
// Holder rewards: what an address can claim (from the weekly files published in rewards/week-XX.json and the
// distributor's state on-chain) and the public numbers behind /rewards/stats (revenue in, amounts published, claims).
// Read-only. The distributor's address comes from contracts/deployments/<chainid>-rewards.json (DeployRewards.s.sol).
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, getAddress, http, isAddress, parseAbi, parseAbiItem, type Address, type Hex } from "viem";
import { latchMerkleDistributorAbi } from "@/contracts/abis";
import { CHAINS, rpcUrl } from "../latch/chains";
import { getDb } from "./db";
import { USDG, revenueWallet } from "./api-v1/payments";

const ROOT = process.cwd();
const pc = () => createPublicClient({ chain: CHAINS.mainnet, transport: http(rpcUrl("mainnet"), { timeout: 20_000, retryCount: 2 }) });

export type RewardsDeployment = { LatchMerkleDistributor: Address; token: Address; owner: Address; sweepTo: Address; claimWindow: number; deployBlock: number; chainId: number };
export type WeekFile = { week: number; root: Hex; token: Address; total: string; totalAmount?: string; generatedAt: string; claims: Record<string, { amount: string; proof: Hex[] }> };

export function rewardsDeployment(): RewardsDeployment | null {
  const f = join(ROOT, "contracts", "deployments", "4663-rewards.json");
  return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as RewardsDeployment) : null;
}

/** Published weeks, newest first. A file is the week's tree; whether it is live on-chain is read separately. */
export function weekFiles(): WeekFile[] {
  const dir = join(ROOT, "rewards");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^week-\d+\.json$/.test(f))
    .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as WeekFile)
    .sort((a, b) => b.week - a.week);
}

type OnChainWeek = { root: Hex; total: bigint; remaining: bigint; sweepAfter: number; swept: boolean };

async function weekInfo(d: Address, week: number): Promise<OnChainWeek> {
  const [root, total, remaining, sweepAfter, swept] = (await pc().readContract({ address: d, abi: latchMerkleDistributorAbi, functionName: "weekInfo", args: [BigInt(week)] })) as readonly [Hex, bigint, bigint, bigint, boolean];
  return { root, total, remaining, sweepAfter: Number(sweepAfter), swept };
}

export type ClaimRow = {
  week: number;
  amount: string;
  proof: Hex[];
  status: "claimable" | "claimed" | "not-published" | "swept" | "root-mismatch";
  sweepAfter: number | null;
};

/** Every published week with an amount for `account`, and whether it can be claimed now. */
export async function claimsFor(raw: string): Promise<{ account: Address; distributor: Address | null; rows: ClaimRow[] }> {
  if (!isAddress(raw, { strict: false })) throw new Error("account must be an address.");
  const account = getAddress(raw);
  const dep = rewardsDeployment();
  const rows: ClaimRow[] = [];
  for (const w of weekFiles()) {
    const c = w.claims[account] ?? Object.entries(w.claims).find(([a]) => a.toLowerCase() === account.toLowerCase())?.[1];
    if (!c) continue;
    if (!dep) {
      rows.push({ week: w.week, amount: c.amount, proof: c.proof, status: "not-published", sweepAfter: null });
      continue;
    }
    const d = dep.LatchMerkleDistributor;
    const [info, claimed] = await Promise.all([
      weekInfo(d, w.week),
      pc().readContract({ address: d, abi: latchMerkleDistributorAbi, functionName: "isClaimed", args: [BigInt(w.week), account] }) as Promise<boolean>,
    ]);
    const status: ClaimRow["status"] =
      BigInt(info.root) === BigInt(0) ? "not-published" : info.root.toLowerCase() !== w.root.toLowerCase() ? "root-mismatch" : claimed ? "claimed" : info.swept ? "swept" : "claimable";
    rows.push({ week: w.week, amount: c.amount, proof: c.proof, status, sweepAfter: info.sweepAfter || null });
  }
  return { account, distributor: dep?.LatchMerkleDistributor ?? null, rows };
}

const erc20 = parseAbi(["function balanceOf(address) view returns (uint256)"]);
const ev = {
  published: parseAbiItem("event WeekPublished(uint256 indexed week, bytes32 root, uint256 total, uint256 sweepAfter)"),
  claimed: parseAbiItem("event Claimed(uint256 indexed week, address indexed account, uint256 amount, address sender)"),
  swept: parseAbiItem("event Swept(uint256 indexed week, uint256 amount)"),
};

function mondayOf(iso: string) {
  const d = new Date(iso);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7))).toISOString().slice(0, 10);
}

/** Cash received per week (USDG base units): x402 payments and API key top-ups recorded by the API. */
function revenueWeeks() {
  const d = getDb();
  const has = (t: string) => !!d.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t);
  const by = new Map<string, { x402: bigint; topups: bigint; calls: number }>();
  const add = (iso: string, k: "x402" | "topups", amount: bigint, call = false) => {
    const w = mondayOf(iso);
    const x = by.get(w) ?? { x402: BigInt(0), topups: BigInt(0), calls: 0 };
    x[k] += amount;
    if (call) x.calls++;
    by.set(w, x);
  };
  if (has("api_payments")) for (const r of d.prepare("SELECT method, amount, created_at FROM api_payments").all() as { method: string; amount: string; created_at: string }[]) if (r.method === "x402") add(r.created_at, "x402", BigInt(r.amount), true);
  if (has("api_payments")) for (const r of d.prepare("SELECT created_at FROM api_payments WHERE method = 'key'").all() as { created_at: string }[]) {
    const w = mondayOf(r.created_at);
    const x = by.get(w) ?? { x402: BigInt(0), topups: BigInt(0), calls: 0 };
    x.calls++;
    by.set(w, x);
  }
  if (has("api_topups")) for (const r of d.prepare("SELECT amount, created_at FROM api_topups").all() as { amount: string; created_at: string }[]) add(r.created_at, "topups", BigInt(r.amount));
  return [...by.entries()].sort().reverse().map(([week, x]) => ({ weekOf: week, paidCalls: x.calls, x402: x.x402.toString(), topUps: x.topups.toString(), total: (x.x402 + x.topups).toString() }));
}

let cache: { at: number; value: unknown } | null = null;

export async function rewardsStats() {
  if (cache && Date.now() - cache.at < 60_000) return cache.value;
  const wallet = revenueWallet();
  const dep = rewardsDeployment();
  const c = pc();
  const [head, walletBalance] = await Promise.all([c.getBlockNumber(), wallet ? c.readContract({ address: USDG, abi: erc20, functionName: "balanceOf", args: [wallet] }) : Promise.resolve(null)]);
  let weeks: { week: number; total: string; claims: number; claimed: string; swept: string | null; sweepAfter: string; publishTx: Hex }[] = [];
  let distributorBalance: bigint | null = null;
  if (dep) {
    const d = dep.LatchMerkleDistributor;
    const from = BigInt(dep.deployBlock);
    const [pub, cl, sw, bal] = await Promise.all([
      c.getLogs({ address: d, event: ev.published, fromBlock: from, toBlock: head }),
      c.getLogs({ address: d, event: ev.claimed, fromBlock: from, toBlock: head }),
      c.getLogs({ address: d, event: ev.swept, fromBlock: from, toBlock: head }),
      c.readContract({ address: USDG, abi: erc20, functionName: "balanceOf", args: [d] }),
    ]);
    distributorBalance = bal;
    weeks = pub
      .map((p) => {
        const week = Number(p.args.week);
        const mine = cl.filter((x) => Number(x.args.week) === week);
        const s = sw.find((x) => Number(x.args.week) === week);
        return {
          week,
          total: p.args.total!.toString(),
          claims: mine.length,
          claimed: mine.reduce((n, x) => n + x.args.amount!, BigInt(0)).toString(),
          swept: s ? s.args.amount!.toString() : null,
          sweepAfter: p.args.sweepAfter!.toString(),
          publishTx: p.transactionHash!,
        };
      })
      .sort((a, b) => b.week - a.week);
  }
  const claimers = new Set<string>();
  for (const w of weekFiles()) for (const a of Object.keys(w.claims)) claimers.add(a.toLowerCase());
  const value = {
    chainId: 4663,
    checkedAt: new Date().toISOString(),
    block: head.toString(),
    token: { symbol: "USDG", address: USDG, decimals: 6 },
    revenueWallet: wallet,
    revenueWalletBalance: walletBalance?.toString() ?? null,
    distributor: dep ? { address: dep.LatchMerkleDistributor, owner: dep.owner, sweepTo: dep.sweepTo, claimWindowSeconds: dep.claimWindow, balance: distributorBalance?.toString() ?? null } : null,
    revenue: revenueWeeks(),
    weeks,
    totals: {
      distributed: weeks.reduce((n, w) => n + BigInt(w.total), BigInt(0)).toString(),
      claimed: weeks.reduce((n, w) => n + BigInt(w.claimed), BigInt(0)).toString(),
      claims: weeks.reduce((n, w) => n + w.claims, 0),
      holdersInTrees: claimers.size,
    },
    note: "Rewards depend on real API revenue. No fixed amount, rate or schedule is promised.",
  };
  cache = { at: Date.now(), value };
  return value;
}
