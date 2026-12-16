// Weekly $LATCH holder snapshot: time-weighted average balances over a week, turned into reward allocations.
//
//   npx tsx scripts/rewards/snapshot.ts --help
//
// 1. Range: --from-block/--to-block, or --week-start/--week-end (unix seconds, end exclusive), or by default the
//    7 days ending at the latest block.
// 2. Holders: every address in a Transfer log of the token, from its deployment block to the end of the range
//    (getLogs in 500k-block chunks, smaller chunks when the RPC refuses a range).
// 3. Samples: the range is cut into N equal slices of time and each slice is sampled once, at a point set by the
//    hash of the range's last block (unknown until the week is over, so nobody can time a buy to a sample; anyone
//    can recompute it). --no-jitter samples the middle of each slice instead. The balance at each sample block is
//    rebuilt from the Transfer logs, because the official RPC keeps no old state; the rebuild is checked against
//    balanceOf (Multicall3) at the head block always, and at every sample block the RPC can serve (all of them on
//    an archive RPC given with --archive-rpc, e.g. https://robinhood.drpc.org). Any difference stops the run.
// 4. Weight = average of the sampled balances, x2 with --boost-latch-accounts for holders that are Latch accounts
//    (an ERC-1167 proxy of the official mainnet implementation of its kind, whose latchKind() matches).
//    Excluded: the zero address, the token itself and every address in --exclude. Other contracts are NOT
//    excluded automatically; they are listed so a human can review them and add them to the exclusions file.
// 5. allocation_i = amount * weight_i / sum(weights), rounded down; the rest (dust) goes to nobody.
//
// Writes the allocations JSON that build-merkle.ts reads, plus a CSV report; --dry-run only prints the stats.
// Read-only: no keys, no transactions.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import {
  createPublicClient,
  encodePacked,
  formatUnits,
  getAddress,
  http,
  keccak256,
  parseAbi,
  parseAbiItem,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { classifyHolder, type HolderKind } from "./latch-accounts";
import type { AllocationsFile } from "./merkle";

const DEFAULT_TOKEN = "0x06629946F09d1ccC242a45e15836376DD45607A0";
const DEFAULT_RPC = "https://rpc.mainnet.chain.robinhood.com";
const MULTICALL3: Address = "0xcA11bde05977b3631167028862bE2a173976CA11";
/** First block to scan per token. $LATCH: its deployment block, found by getCode bisection on an archive RPC
 *  (robinhood.drpc.org); the official RPC cannot answer getCode at old blocks. */
const KNOWN_DEPLOY_BLOCKS: Record<string, bigint> = { [DEFAULT_TOKEN]: BigInt(136_127_796) };
const MAX_LOG_CHUNK = BigInt(500_000);
const MIN_LOG_CHUNK = BigInt(1_000);
const CALLS_PER_MULTICALL = 400;
const PARALLEL = 4; // the official RPC answers 429 above roughly 10 requests in flight

const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const ERC20 = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
]);
const HELP = `usage: npx tsx scripts/rewards/snapshot.ts [options]

Range (pick one; default: the 7 days ending at the latest block)
  --from-block N --to-block N     inclusive block range
  --week-start T --week-end T     unix seconds, end exclusive

Options
  --token ADDR                    token whose holders are rewarded (default ${DEFAULT_TOKEN}, $LATCH)
  --samples N                     sample points across the range (default 7)
  --no-jitter                     sample the middle of each slice instead of a point set by the last block's hash
  --rpc URL                       JSON-RPC endpoint for everything (default ${DEFAULT_RPC})
  --archive-rpc URL               archive endpoint used only to check balanceOf at the sample blocks
                                  (e.g. https://robinhood.drpc.org; the official RPC keeps no old state)
  --exclude FILE                  JSON list of {address, reason} to leave out (LP pools, CEX/bridge, team)
  --boost-latch-accounts          weight x2 for holders that are official Latch accounts
  --amount N                      base units of the payout token to distribute (required unless --dry-run)
  --payout-token ADDR             the token paid out, e.g. USDG (required unless --dry-run)
  --week N                        week number (required unless --dry-run)
  --deploy-block N                first block to scan for Transfer logs (default: found with getCode)
  --out FILE                      allocations JSON (default rewards/allocations-week-XX.json)
  --csv FILE                      CSV report (default rewards/allocations-week-XX.csv)
  --dry-run                       print the stats only, write nothing
  -h, --help                      this text

Then: npx tsx scripts/rewards/build-merkle.ts rewards/allocations-week-XX.json`;

type Opts = ReturnType<typeof readOpts>;

function readOpts() {
  const { values } = parseArgs({
    options: {
      token: { type: "string", default: DEFAULT_TOKEN },
      "from-block": { type: "string" },
      "to-block": { type: "string" },
      "week-start": { type: "string" },
      "week-end": { type: "string" },
      samples: { type: "string", default: "7" },
      "no-jitter": { type: "boolean", default: false },
      rpc: { type: "string", default: DEFAULT_RPC },
      "archive-rpc": { type: "string" },
      exclude: { type: "string" },
      "boost-latch-accounts": { type: "boolean", default: false },
      amount: { type: "string" },
      "payout-token": { type: "string" },
      week: { type: "string" },
      "deploy-block": { type: "string" },
      out: { type: "string" },
      csv: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
    strict: true,
  });
  if (values.help) {
    console.log(HELP);
    process.exit(0);
  }
  const int = (name: string, v: string | undefined) => {
    if (v === undefined) return undefined;
    if (!/^[0-9]+$/.test(v)) throw new Error(`--${name}: expected a non-negative integer, got ${v}`);
    return BigInt(v);
  };
  const o = {
    token: getAddress(values.token!),
    fromBlock: int("from-block", values["from-block"]),
    toBlock: int("to-block", values["to-block"]),
    weekStart: int("week-start", values["week-start"]),
    weekEnd: int("week-end", values["week-end"]),
    samples: Number(int("samples", values.samples)),
    jitter: !values["no-jitter"],
    rpc: values.rpc!,
    archiveRpc: values["archive-rpc"],
    exclude: values.exclude,
    boost: values["boost-latch-accounts"]!,
    amount: int("amount", values.amount),
    payoutToken: values["payout-token"] ? getAddress(values["payout-token"]) : undefined,
    week: values.week !== undefined ? Number(int("week", values.week)) : undefined,
    deployBlock: int("deploy-block", values["deploy-block"]),
    out: values.out,
    csv: values.csv,
    dryRun: values["dry-run"]!,
  };
  if (o.samples < 1 || o.samples > 1000) throw new Error("--samples: 1..1000");
  if ((o.fromBlock === undefined) !== (o.toBlock === undefined)) throw new Error("give both --from-block and --to-block");
  if ((o.weekStart === undefined) !== (o.weekEnd === undefined)) throw new Error("give both --week-start and --week-end");
  if (o.fromBlock !== undefined && o.weekStart !== undefined) throw new Error("give a block range or a time range, not both");
  if (o.fromBlock !== undefined && o.fromBlock > o.toBlock!) throw new Error("--from-block is after --to-block");
  if (o.weekStart !== undefined && o.weekStart >= o.weekEnd!) throw new Error("--week-start is not before --week-end");
  if (!o.dryRun) {
    if (o.amount === undefined || o.amount === BigInt(0)) throw new Error("--amount is required (base units of the payout token)");
    if (!o.payoutToken) throw new Error("--payout-token is required");
    if (o.week === undefined) throw new Error("--week is required");
  }
  return o;
}

type Exclusion = { address: Address; reason: string };

function readExclusions(path: string | undefined): Exclusion[] {
  if (!path) return [];
  const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
  const list = Array.isArray(raw) ? raw : (raw as { exclude?: unknown }).exclude;
  if (!Array.isArray(list)) throw new Error(`${path}: expected an array or {"exclude": [...]}`);
  return list.map((e, i) => {
    const { address, reason } = e as { address?: string; reason?: string };
    if (!address || !reason) throw new Error(`${path}[${i}]: needs "address" and "reason"`);
    return { address: getAddress(address), reason };
  });
}

/** Runs `fn` over `items` with at most `n` in flight; results in input order. */
async function pool<T, R>(items: T[], n: number, fn: (t: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    }),
  );
  return out;
}

function makeChain(client: PublicClient) {
  const tsCache = new Map<bigint, { ts: bigint; hash: Hex }>();
  async function block(n: bigint) {
    let b = tsCache.get(n);
    if (!b) {
      const blk = await client.getBlock({ blockNumber: n });
      b = { ts: blk.timestamp, hash: blk.hash! };
      tsCache.set(n, b);
    }
    return b;
  }
  /** Largest block in [lo, hi] with timestamp <= t (lo if none). Interpolation steps alternate with bisection. */
  async function blockAtOrBefore(t: bigint, lo: bigint, hi: bigint): Promise<bigint> {
    let tLo = (await block(lo)).ts;
    let tHi = (await block(hi)).ts;
    if (tHi <= t) return hi;
    if (tLo > t) return lo;
    for (let step = 0; hi - lo > BigInt(1); step++) {
      let mid = (lo + hi) / BigInt(2);
      if (step % 2 === 0 && tHi > tLo) {
        mid = lo + ((t - tLo) * (hi - lo)) / (tHi - tLo);
        if (mid <= lo) mid = lo + BigInt(1);
        if (mid >= hi) mid = hi - BigInt(1);
      }
      const tm = (await block(mid)).ts;
      if (tm <= t) [lo, tLo] = [mid, tm];
      else [hi, tHi] = [mid, tm];
    }
    return lo;
  }
  return { block, blockAtOrBefore, calls: () => tsCache.size };
}

async function findDeployBlock(client: PublicClient, token: Address, hi: bigint): Promise<bigint> {
  try {
    let lo = BigInt(0);
    if ((await client.getCode({ address: token, blockNumber: hi })) === undefined) throw new Error("no code at range end");
    while (lo < hi) {
      const mid = (lo + hi) / BigInt(2);
      const code = await client.getCode({ address: token, blockNumber: mid });
      if (code && code !== "0x") hi = mid;
      else lo = mid + BigInt(1);
    }
    return lo;
  } catch (e) {
    console.warn(`warning: could not find the deployment block (${(e as Error).message.split("\n")[0]}); scanning from 0`);
    return BigInt(0);
  }
}

type TransferLog = { block: bigint; index: number; from: Address; to: Address; value: bigint };

async function fetchTransfers(client: PublicClient, token: Address, from: bigint, to: bigint) {
  const logs: TransferLog[] = [];
  let chunk = MAX_LOG_CHUNK;
  let start = from;
  let requests = 0;
  while (start <= to) {
    const end = start + chunk - BigInt(1) < to ? start + chunk - BigInt(1) : to;
    try {
      requests++;
      const got = await client.getLogs({ address: token, event: TRANSFER, fromBlock: start, toBlock: end });
      for (const l of got) {
        logs.push({ block: l.blockNumber!, index: l.logIndex!, from: getAddress(l.args.from!), to: getAddress(l.args.to!), value: l.args.value! });
      }
      start = end + BigInt(1);
      if (chunk < MAX_LOG_CHUNK) chunk = chunk * BigInt(2) > MAX_LOG_CHUNK ? MAX_LOG_CHUNK : chunk * BigInt(2);
    } catch (e) {
      if (chunk <= MIN_LOG_CHUNK) throw e;
      chunk = chunk / BigInt(4) < MIN_LOG_CHUNK ? MIN_LOG_CHUNK : chunk / BigInt(4);
    }
  }
  logs.sort((a, b) => (a.block === b.block ? a.index - b.index : a.block < b.block ? -1 : 1));
  return { logs, requests };
}

async function balancesAt(client: PublicClient, token: Address, holders: Address[], blockNumber: bigint): Promise<bigint[]> {
  const chunks: Address[][] = [];
  for (let i = 0; i < holders.length; i += CALLS_PER_MULTICALL) chunks.push(holders.slice(i, i + CALLS_PER_MULTICALL));
  const parts = await pool(chunks, PARALLEL, async (chunk) => {
    const res = await client.multicall({
      contracts: chunk.map((h) => ({ address: token, abi: ERC20, functionName: "balanceOf" as const, args: [h] as const })),
      blockNumber,
      multicallAddress: MULTICALL3,
      allowFailure: false,
      batchSize: 0,
    });
    return res as bigint[];
  });
  return parts.flat();
}

async function classify(client: PublicClient, holders: Address[]): Promise<HolderKind[]> {
  return pool(holders, PARALLEL, (h) => classifyHolder(client, h));
}

const csvCell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

async function main() {
  const t0 = Date.now();
  const lap = (() => {
    let last = t0;
    return (what: string) => {
      const now = Date.now();
      console.log(`  [${((now - last) / 1000).toFixed(1)}s] ${what}`);
      last = now;
    };
  })();
  const o: Opts = readOpts();
  const exclusions = readExclusions(o.exclude);
  const client = createPublicClient({ transport: http(o.rpc, { retryCount: 5, retryDelay: 500, timeout: 60_000 }) }) as PublicClient;
  const archive = o.archiveRpc
    ? (createPublicClient({ transport: http(o.archiveRpc, { retryCount: 5, retryDelay: 500, timeout: 60_000 }) }) as PublicClient)
    : client;
  const chain = makeChain(client);

  const [symbol, decimals, head] = await Promise.all([
    client.readContract({ address: o.token, abi: ERC20, functionName: "symbol" }),
    client.readContract({ address: o.token, abi: ERC20, functionName: "decimals" }),
    client.getBlockNumber(),
  ]);
  console.log(`token ${symbol} ${o.token} (${decimals} decimals), rpc ${o.rpc}, head ${head}`);

  // ---- range
  let fromBlock: bigint, toBlock: bigint, tFrom: bigint, tTo: bigint;
  if (o.fromBlock !== undefined) {
    if (o.toBlock! > head) throw new Error(`--to-block ${o.toBlock} is past the head ${head}`);
    [fromBlock, toBlock] = [o.fromBlock, o.toBlock!];
    [tFrom, tTo] = [(await chain.block(fromBlock)).ts, (await chain.block(toBlock)).ts + BigInt(1)];
  } else {
    tTo = o.weekEnd ?? (await chain.block(head)).ts + BigInt(1);
    tFrom = o.weekStart ?? tTo - BigInt(7) * BigInt(86_400);
    if ((await chain.block(head)).ts < tTo - BigInt(1)) throw new Error("the range ends after the latest block; wait until the week is over");
    toBlock = await chain.blockAtOrBefore(tTo - BigInt(1), BigInt(0), head);
    fromBlock = (await chain.blockAtOrBefore(tFrom - BigInt(1), BigInt(0), toBlock)) + BigInt(1);
  }
  const endHash = (await chain.block(toBlock)).hash;
  const span = tTo - tFrom;
  const sampleTimes: bigint[] = [];
  for (let i = 0; i < o.samples; i++) {
    const a = tFrom + (span * BigInt(i)) / BigInt(o.samples);
    const b = tFrom + (span * BigInt(i + 1)) / BigInt(o.samples);
    const len = b - a > BigInt(0) ? b - a : BigInt(1);
    const off = o.jitter ? BigInt(keccak256(encodePacked(["bytes32", "uint256"], [endHash, BigInt(i)]))) % len : len / BigInt(2);
    sampleTimes.push(a + off);
  }
  const sampleBlocks = await Promise.all(sampleTimes.map((t) => chain.blockAtOrBefore(t, fromBlock, toBlock)));
  const iso = (t: bigint) => new Date(Number(t) * 1000).toISOString();
  console.log(`range blocks ${fromBlock}..${toBlock} (${iso(tFrom)} .. ${iso(tTo)}), ${o.samples} samples${o.jitter ? " (jitter from the last block hash)" : " (slice midpoints)"}`);
  for (let i = 0; i < sampleBlocks.length; i++) console.log(`  sample ${i + 1}: block ${sampleBlocks[i]} @ ${iso((await chain.block(sampleBlocks[i])).ts)}`);
  lap(`range and sample blocks (${chain.calls()} block headers)`);

  // ---- holders
  const deployBlock = o.deployBlock ?? KNOWN_DEPLOY_BLOCKS[o.token] ?? (await findDeployBlock(client, o.token, toBlock));
  const { logs, requests } = await fetchTransfers(client, o.token, deployBlock, toBlock);
  const seen = new Set<Address>();
  for (const l of logs) {
    seen.add(l.from);
    seen.add(l.to);
  }
  const zero = getAddress("0x0000000000000000000000000000000000000000");
  seen.delete(zero);
  seen.delete(o.token);
  const holders = [...seen].sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1));
  lap(`${logs.length} Transfer logs from block ${deployBlock} in ${requests} getLogs calls, ${holders.length} addresses`);

  // ---- balances at each sample, rebuilt from the Transfer logs
  // The official RPC keeps only recent state (eth_call at a block more than ~20k blocks old fails), so balanceOf
  // cannot be read at most sample blocks there. The logs give the exact balance at any block for a standard ERC-20;
  // they are checked against balanceOf at the head (always), and at every sample block the RPC can serve (all of
  // them with an archive RPC given with --archive-rpc, e.g. https://robinhood.drpc.org). Any difference stops the run.
  const replay = new Map<Address, bigint>();
  const apply = (l: TransferLog) => {
    replay.set(l.from, (replay.get(l.from) ?? BigInt(0)) - l.value);
    replay.set(l.to, (replay.get(l.to) ?? BigInt(0)) + l.value);
  };
  const samples: bigint[][] = [];
  let li = 0;
  for (const b of sampleBlocks) {
    for (; li < logs.length && logs[li].block <= b; li++) apply(logs[li]);
    samples.push(holders.map((h) => replay.get(h) ?? BigInt(0)));
  }
  const negative = holders.filter((h) => (replay.get(h) ?? BigInt(0)) < BigInt(0));
  if (negative.length) throw new Error(`log replay gives negative balances (${negative.slice(0, 3).join(", ")}...): Transfer logs are missing`);

  const compare = (what: string, expected: bigint[], actual: bigint[]) => {
    const bad = holders.filter((_, i) => expected[i] !== actual[i]);
    if (bad.length) {
      throw new Error(`${what}: ${bad.length} balanceOf values differ from the Transfer log replay (first ${bad[0]}); non-standard token or missing logs`);
    }
  };
  let checkedSamples = 0;
  let preDeploy = 0;
  for (let s = 0; s < sampleBlocks.length; s++) {
    if (sampleBlocks[s] < deployBlock) {
      if (samples[s].some((v) => v !== BigInt(0))) throw new Error(`sample block ${sampleBlocks[s]} is before the deployment block but has balances`);
      preDeploy++; // the token did not exist yet: every balance is 0
      continue;
    }
    let actual: bigint[];
    try {
      actual = await balancesAt(archive, o.token, holders, sampleBlocks[s]);
    } catch {
      continue; // historical state not served by this RPC
    }
    compare(`sample block ${sampleBlocks[s]}`, samples[s], actual);
    checkedSamples++;
  }
  const checkBlock = await client.getBlockNumber();
  const later = await fetchTransfers(client, o.token, toBlock + BigInt(1), checkBlock);
  for (; li < logs.length; li++) apply(logs[li]);
  for (const l of later.logs) apply(l);
  compare(`head block ${checkBlock}`, holders.map((h) => replay.get(h) ?? BigInt(0)), await balancesAt(client, o.token, holders, checkBlock));
  lap(`balances from the log replay; checked against balanceOf at the head ${checkBlock} and at ${checkedSamples}/${sampleBlocks.length} sample blocks${preDeploy ? `, ${preDeploy} before the token existed` : ""}${checkedSamples + preDeploy < sampleBlocks.length ? " (the others: no historical state on this RPC; see --archive-rpc)" : ""}`);

  // ---- weights
  const excluded = new Map(exclusions.map((e) => [e.address, e.reason]));
  const avg = holders.map((_, i) => samples.reduce((s, col) => s + col[i], BigInt(0)) / BigInt(sampleBlocks.length));
  const live = holders.map((h, i) => ({ h, i })).filter(({ i }) => avg[i] > BigInt(0));
  const checks = await classify(client, live.map((x) => x.h));
  lap(`code / latchKind checks for ${live.length} holders with a balance`);

  type Row = { address: Address; avg: bigint; hasCode: boolean; eip7702?: boolean; latch?: string; excluded?: string; weight: bigint; allocation: bigint };
  const rows: Row[] = live.map(({ h, i }, k) => {
    const c = checks[k];
    const reason = excluded.get(h);
    const mult = o.boost && c.latch ? BigInt(2) : BigInt(1);
    return { address: h, avg: avg[i], hasCode: c.hasCode, eip7702: c.eip7702, latch: c.latch, excluded: reason, weight: reason ? BigInt(0) : avg[i] * mult, allocation: BigInt(0) };
  });
  const sumWeights = rows.reduce((s, r) => s + r.weight, BigInt(0));
  const amount = o.amount ?? BigInt(0);
  let distributed = BigInt(0);
  if (amount > BigInt(0) && sumWeights > BigInt(0)) {
    for (const r of rows) {
      r.allocation = (amount * r.weight) / sumWeights;
      distributed += r.allocation;
    }
  }
  const dust = amount - distributed;

  // ---- report
  const fmt = (v: bigint) => Number(formatUnits(v, decimals)).toLocaleString("en-US", { maximumFractionDigits: 2 });
  const eligible = rows.filter((r) => r.weight > BigInt(0));
  const totalAvg = rows.reduce((s, r) => s + r.avg, BigInt(0));
  console.log(`\nholders with a balance in the range: ${rows.length} (eligible ${eligible.length}, excluded ${rows.length - eligible.length})`);
  console.log(`sum of average balances: ${fmt(totalAvg)} ${symbol}; eligible: ${fmt(eligible.reduce((s, r) => s + r.avg, BigInt(0)))} ${symbol}`);
  const unusedExclusions = exclusions.filter((e) => !rows.some((r) => r.address === e.address));
  for (const r of rows.filter((r) => r.excluded)) console.log(`  excluded ${r.address} ${fmt(r.avg)} ${symbol} (${r.excluded})`);
  for (const e of unusedExclusions) console.log(`  exclusion ${e.address} holds nothing in the range (${e.reason})`);
  const latch = rows.filter((r) => r.latch);
  console.log(`Latch accounts holding ${symbol}: ${latch.length}${o.boost ? " (weight x2)" : " (no boost; --boost-latch-accounts to double)"}`);
  for (const r of latch) console.log(`  ${r.address} ${r.latch} ${fmt(r.avg)} ${symbol}`);
  console.log(`EOAs with an EIP-7702 delegation (treated as EOAs): ${rows.filter((r) => r.eip7702).length}`);
  const review = rows.filter((r) => r.hasCode && !r.latch && !r.excluded).sort((a, b) => (b.avg > a.avg ? 1 : -1));
  if (review.length) {
    console.log(`\nREVIEW: ${review.length} holder(s) with contract code that are neither Latch accounts nor excluded (LP pool? bridge? multisig?):`);
    for (const r of review) console.log(`  ${r.address} ${fmt(r.avg)} ${symbol} (${sumWeights ? ((Number(r.weight) / Number(sumWeights)) * 100).toFixed(2) : "0"}% of weight)`);
  }
  const top = [...eligible].sort((a, b) => (b.weight > a.weight ? 1 : -1)).slice(0, 10);
  console.log(`\ntop ${top.length} by weight:`);
  for (const r of top) {
    const share = sumWeights ? (Number((r.weight * BigInt(1_000_000)) / sumWeights) / 10_000).toFixed(2) : "0";
    console.log(`  ${r.address} ${fmt(r.avg)} ${symbol} ${share}%${r.hasCode ? (r.latch ? " [latch]" : " [contract]") : ""}${amount ? ` -> ${r.allocation}` : ""}`);
  }
  if (amount > BigInt(0)) console.log(`\namount ${amount}, distributed ${distributed}, dust ${dust} (not distributed)`);

  if (o.dryRun) {
    console.log(`\ndry run: nothing written. total ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    return;
  }

  // ---- files
  const tag = String(o.week).padStart(2, "0");
  const out = o.out ?? join("rewards", `allocations-week-${tag}.json`);
  const csv = o.csv ?? out.replace(/\.json$/, "") + ".csv";
  const allocations: Record<string, string> = {};
  for (const r of [...rows].sort((a, b) => (a.address.toLowerCase() < b.address.toLowerCase() ? -1 : 1))) {
    if (r.allocation > BigInt(0)) allocations[r.address] = r.allocation.toString();
  }
  const file: AllocationsFile = {
    week: o.week!,
    token: o.payoutToken!,
    totalAmount: amount.toString(),
    generatedAt: iso(tTo),
    allocations,
    snapshot: {
      holderToken: o.token,
      rpc: o.rpc,
      fromBlock: fromBlock.toString(),
      toBlock: toBlock.toString(),
      start: iso(tFrom),
      end: iso(tTo),
      samples: await Promise.all(sampleBlocks.map(async (b) => ({ block: b.toString(), time: iso((await chain.block(b)).ts) }))),
      jitter: o.jitter,
      boostLatchAccounts: o.boost,
      excluded: rows.filter((r) => r.excluded).map((r) => ({ address: r.address, reason: r.excluded, avgBalance: r.avg.toString() })),
      distributed: distributed.toString(),
      dust: dust.toString(),
    },
  };
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(file, null, 2) + "\n");
  const lines = ["address,avg_balance_base,avg_balance,latch_account,kind,excluded,weight,share_pct,allocation_base"];
  for (const r of [...rows].sort((a, b) => (b.avg > a.avg ? 1 : b.avg < a.avg ? -1 : 0))) {
    const share = sumWeights ? (Number((r.weight * BigInt(1_000_000_000)) / sumWeights) / 10_000_000).toFixed(7) : "0";
    lines.push([r.address, r.avg.toString(), formatUnits(r.avg, decimals), r.latch ?? "", r.hasCode ? "contract" : r.eip7702 ? "eip7702" : "eoa", csvCell(r.excluded ?? ""), r.weight.toString(), share, r.allocation.toString()].join(","));
  }
  mkdirSync(dirname(csv), { recursive: true });
  writeFileSync(csv, lines.join("\n") + "\n");
  console.log(`\nwritten ${out} (${Object.keys(allocations).length} allocations) and ${csv}. total ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  console.log(`next: npx tsx scripts/rewards/build-merkle.ts ${out}`);
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
