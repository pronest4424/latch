// Candidate address list for the pilot, from public on-chain data only:
// 1. rank contracts on Robinhood Chain mainnet by how many transactions called them in the last N blocks,
// 2. run Latch's authority inspector on the top ones and collect the ECDSA keys (EOAs) that control them.
//   npx tsx --tsconfig tsconfig.json research/octio-pilot/find-admins.ts [--blocks 3000] [--top 50]
import { writeFileSync } from "node:fs";
import { createPublicClient, http, type Address } from "viem";
import { inspect } from "../../src/lib/inspect/inspect";
import { rpcUrl } from "../../src/lib/latch/chains";

const arg = (n: string, d: string) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : d);
const BLOCKS = Number(arg("--blocks", "3000"));
const TOP = Number(arg("--top", "50"));
const c = createPublicClient({ transport: http(rpcUrl("mainnet"), { timeout: 30_000, retryCount: 3, batch: { batchSize: 50 } }) });

async function main() {
  const head = await c.getBlockNumber();
  const counts = new Map<Address, number>();
  let txs = 0;
  for (let b = head; b > head - BigInt(BLOCKS); b -= BigInt(50)) {
    const nums = Array.from({ length: 50 }, (_, i) => b - BigInt(i)).filter((x) => x > head - BigInt(BLOCKS));
    const blocks = await Promise.all(nums.map((n) => c.getBlock({ blockNumber: n, includeTransactions: true }).catch(() => null)));
    for (const blk of blocks) for (const t of blk?.transactions ?? []) {
      if (typeof t === "string" || !t.to) continue;
      txs++;
      counts.set(t.to, (counts.get(t.to) ?? 0) + 1);
    }
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const contracts: { address: Address; calls: number }[] = [];
  for (const [address, calls] of ranked) {
    if (contracts.length >= TOP) break;
    const code = await c.getCode({ address }).catch(() => undefined);
    if (code && code !== "0x" && !code.startsWith("0xef0100")) contracts.push({ address, calls });
  }
  console.log(`blocks ${head - BigInt(BLOCKS) + BigInt(1)}..${head}: ${txs} transactions, ${counts.size} distinct targets, ${contracts.length} contracts kept`);
  const admins = new Map<Address, { rank: number; power: string }>();
  const perContract: { rank: number; contract: Address; calls: number; ecdsaRoots: number; score: number | null; error?: string }[] = [];
  for (const [i, k] of contracts.entries()) {
    try {
      const r = await inspect("mainnet", k.address);
      const eoas = r.nodes.filter((n) => n.kind === "eoa");
      for (const n of eoas) if (!admins.has(n.address)) admins.set(n.address, { rank: i + 1, power: r.edges.find((e) => e.from === n.address)?.power ?? "" });
      perContract.push({ rank: i + 1, contract: k.address, calls: k.calls, ecdsaRoots: eoas.length, score: r.score });
    } catch (e) {
      perContract.push({ rank: i + 1, contract: k.address, calls: k.calls, ecdsaRoots: 0, score: null, error: (e as Error).message.slice(0, 120) });
    }
  }
  writeFileSync("research/octio-pilot/candidates.json", JSON.stringify({ scannedAt: new Date().toISOString(), fromBlock: String(head - BigInt(BLOCKS) + BigInt(1)), toBlock: String(head), transactions: txs, contracts: perContract, admins: [...admins.entries()].map(([address, v]) => ({ address, ...v })) }, null, 2));
  console.log(`${admins.size} distinct EOA admins across ${perContract.filter((p) => p.ecdsaRoots > 0).length} contracts`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
