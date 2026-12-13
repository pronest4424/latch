#!/usr/bin/env node
// Gas of checking N ML-DSA-44 signatures as N separate transactions vs one LatchBatchVerifier.verifyBatch call,
// measured with eth_estimateGas against the deployed contracts (read-only: nothing is sent). Transaction gas, so it
// includes the 21,000 base cost and the calldata of each transaction. Signatures: the Latch-context ML-DSA-44
// fixtures (contracts/test/fixtures/mldsa44.json), keys expanded by the deployed verifier, as Latch accounts store them.
//
//   node scripts/batch-gas.mjs [--network mainnet|testnet] [--json out.json]
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, encodeFunctionData, http, parseAbi, stringToHex } from "viem";

const arg = (n, d) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : d);
const network = arg("--network", "mainnet");
const root = process.cwd();
const dep = JSON.parse(readFileSync(join(root, "src", "contracts", "deployments.json"), "utf8"))[network];
const RPC = { mainnet: "https://rpc.mainnet.chain.robinhood.com", testnet: "https://rpc.testnet.chain.robinhood.com" }[network];
const client = createPublicClient({ transport: http(RPC, { timeout: 60_000, retryCount: 4, retryDelay: 1500 }) });
const verifier = dep.contracts.MLDSA44Verifier.address;
const batch = dep.contracts.LatchBatchVerifier.address;
const CTX = stringToHex("latch/v1");

const vAbi = parseAbi([
  "function expandKey(bytes pk) view returns (bytes)",
  "function verifyExpanded(bytes ek, bytes message, bytes ctx, bytes sig) view returns (bool)",
]);
const bAbi = parseAbi(["struct Entry { bytes message; bytes key; bool isExpanded; bytes sig; }", "function verifyBatch(Entry[] entries) view returns (bool)"]);

const fx = JSON.parse(readFileSync(join(root, "contracts", "test", "fixtures", "mldsa44.json"), "utf8"));
const cases = fx.cases.filter((c) => c.ctx.toLowerCase() === CTX.toLowerCase());

async function main() {
  const entries = [];
  for (const c of cases) {
    const ek = await client.readContract({ address: verifier, abi: vAbi, functionName: "expandKey", args: [c.pk] });
    entries.push({ message: c.msg, key: ek, isExpanded: true, sig: c.sig });
  }
  const est = async (to, data) => {
    const [gas, ok] = await Promise.all([client.estimateGas({ to, data }), client.call({ to, data })]);
    return { gas, ok: BigInt(ok.data ?? "0x0") === BigInt(1) };
  };
  const singles = [];
  for (const e of entries) singles.push(await est(verifier, encodeFunctionData({ abi: vAbi, functionName: "verifyExpanded", args: [e.key, e.message, CTX, e.sig] })));
  const sep = singles.reduce((a, s) => a + s.gas, BigInt(0));
  const all = await est(batch, encodeFunctionData({ abi: bAbi, functionName: "verifyBatch", args: [entries] }));
  const bad = entries.map((e) => ({ ...e }));
  const s0 = bad[0].sig;
  bad[0].sig = `${s0.slice(0, 202)}${((parseInt(s0.slice(202, 204), 16) ^ 1) & 255).toString(16).padStart(2, "0")}${s0.slice(204)}`;
  const early = await est(batch, encodeFunctionData({ abi: bAbi, functionName: "verifyBatch", args: [bad] }));
  if (!singles.every((s) => s.ok) || !all.ok || early.ok) throw new Error("unexpected verification result");

  const n = entries.length;
  const saved = sep - all.gas;
  const pct = (Number(saved) / Number(sep)) * 100;
  const savedEarly = sep - early.gas;
  const fmt = (x) => BigInt(x).toLocaleString("en-US");
  const head = await client.getBlockNumber();
  console.log(`LatchBatchVerifier gas on Robinhood Chain ${network} (eth_estimateGas, block ~${head})`);
  console.log(`verifier ${verifier}   batch ${batch}`);
  console.log(`${n} ML-DSA-44 signatures, expanded keys (15,424 bytes each), context "latch/v1"`);
  console.log("");
  console.log(`  ${n} separate verifyExpanded transactions   ${fmt(sep).padStart(12)} gas   (${singles.map((s) => fmt(s.gas)).join(" + ")})`);
  console.log(`  1 verifyBatch transaction, all valid       ${fmt(all.gas).padStart(12)} gas   saved ${fmt(saved)} (${pct.toFixed(2)}%)`);
  console.log(`  1 verifyBatch, entry 0 invalid             ${fmt(early.gas).padStart(12)} gas   stops after 1 check (${((Number(savedEarly) / Number(sep)) * 100).toFixed(1)}% less than checking all ${n})`);
  console.log("");
  console.log("A valid batch still runs every verification: the saving is the per-transaction overhead only.");
  console.log("The gain is one call that fails fast at the first bad signature.");
  const json = arg("--json");
  if (json)
    writeFileSync(
      json,
      JSON.stringify(
        { network, measuredAt: new Date().toISOString(), block: head.toString(), method: "eth_estimateGas", verifier, batch, signatures: n, separate: sep.toString(), separateEach: singles.map((s) => s.gas.toString()), batchAllValid: all.gas.toString(), saved: saved.toString(), savedPercent: Number(pct.toFixed(2)), batchEntry0Invalid: early.gas.toString() },
        null,
        2,
      ) + "\n",
    );
}

main().catch((e) => {
  console.error(e.shortMessage ?? e.message);
  process.exit(1);
});
