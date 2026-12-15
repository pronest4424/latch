#!/usr/bin/env node
// contracts/deployments/<chainid>.json (written by script/Deploy.s.sol) → src/contracts/deployments.json (read by the site).
// Usage: node scripts/sync-deployments.mjs <testnet|mainnet> [--from <chainid>] [--demo '<json>'] [--tx <run-latest.json>]
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const [network, ...rest] = process.argv.slice(2);
const flag = (k) => { const i = rest.indexOf(`--${k}`); return i >= 0 ? rest[i + 1] : undefined; };
if (!["testnet", "mainnet"].includes(network)) throw new Error("usage: sync-deployments.mjs <testnet|mainnet>");
const chainId = Number(flag("from") ?? (network === "testnet" ? 46630 : 4663));
const src = JSON.parse(readFileSync(join(root, "contracts/deployments", `${chainId}.json`), "utf8"));
const names = ["MLDSA44Verifier", "SLHDSASha2128sVerifier", "LatchAccountFactory", "LatchHybridFactory", "LatchControllerFactory"];

// v2 additions (script/DeployV2.s.sol → deployments/<chainid>-v2.json), if deployed on this chain.
const v2File = join(root, "contracts/deployments", `${chainId}-v2.json`);
const v2 = existsSync(v2File) ? JSON.parse(readFileSync(v2File, "utf8")) : undefined;
if (v2) {
  if (v2.MLDSA44Verifier?.toLowerCase() !== src.MLDSA44Verifier?.toLowerCase()) throw new Error("v2 deployment uses a different verifier");
  for (const n of ["LatchControllerV2Factory", "LatchBatchVerifier"]) {
    src[n] = v2[n];
    names.push(n);
  }
  src.LatchControllerV2Implementation = v2.LatchControllerV2Implementation;
}

// ZK account (script/DeployZK.s.sol → deployments/<chainid>-zk.json), if deployed on this chain. The testnet
// deployment made before the internal review is kept as <chainid>-zk-prereview.json and is not published.
const zkFile = join(root, "contracts/deployments", `${chainId}-zk.json`);
const zk = existsSync(zkFile) ? JSON.parse(readFileSync(zkFile, "utf8")) : undefined;
if (zk) {
  if (zk.MLDSA44Verifier?.toLowerCase() !== src.MLDSA44Verifier?.toLowerCase()) throw new Error("ZK deployment uses a different verifier");
  for (const n of ["LatchZKAccountFactory", "LatchMLDSAProofVerifier", "SP1VerifierGroth16"]) {
    src[n] = zk[n];
    names.push(n);
  }
  src.LatchZKAccountImplementation = zk.LatchZKAccountImplementation;
}

// Optional: tx hashes and blocks from the forge broadcast file.
const txs = {};
let deployer;
for (const script of ["Deploy.s.sol", "DeployV2.s.sol", "DeployZK.s.sol", "../research/zk-mldsa-groth16/contracts/broadcast/DeploySP1Verifier.s.sol"]) {
  const runFile = script.startsWith("../")
    ? join(root, script.slice(3), String(chainId), "run-latest.json")
    : join(root, "contracts/broadcast", script, String(chainId), "run-latest.json");
  if (!existsSync(runFile)) continue;
  const run = JSON.parse(readFileSync(runFile, "utf8"));
  for (const t of run.transactions ?? []) if (t.contractName && t.contractAddress) txs[t.contractAddress.toLowerCase()] = { tx: t.hash };
  if (script === "Deploy.s.sol") deployer = run.transactions?.[0]?.transaction?.from;
  for (const r of run.receipts ?? []) {
    const k = r.contractAddress?.toLowerCase();
    if (k && txs[k]) {
      txs[k].block = Number(r.blockNumber);
      txs[k].gasUsed = Number(r.gasUsed);
      txs[k].feeWei = (BigInt(r.gasUsed) * BigInt(r.effectiveGasPrice)).toString();
    }
  }
}

// When the first contract was mined (block timestamp from the chain), not when this script ran.
const RPC = { 46630: "https://rpc.testnet.chain.robinhood.com", 4663: "https://rpc.mainnet.chain.robinhood.com" };
async function blockTime(block) {
  if (!block || !RPC[chainId]) return null;
  try {
    const res = await fetch(RPC[chainId], {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getBlockByNumber", params: ["0x" + block.toString(16), false] }),
    });
    const j = await res.json();
    return new Date(Number(BigInt(j.result.timestamp)) * 1000).toISOString();
  } catch {
    return null;
  }
}
const v1Blocks = ["MLDSA44Verifier", "SLHDSASha2128sVerifier", "LatchAccountFactory", "LatchHybridFactory", "LatchControllerFactory"]
  .map((n) => txs[src[n]?.toLowerCase()]?.block ?? Infinity);
const firstBlock = Math.min(...v1Blocks);
const minedAt = Number.isFinite(firstBlock) ? await blockTime(firstBlock) : null;

// End-to-end run written by scripts/e2e-chain.ts, if one exists for this chain.
const e2eFile = join(root, "contracts/deployments", `e2e-${chainId}.json`);
const e2e = existsSync(e2eFile) ? JSON.parse(readFileSync(e2eFile, "utf8")) : undefined;
// End-to-end run of the v2 contracts (contracts/script/E2EV2.s.sol), if one exists for this chain.
const e2eV2File = join(root, "contracts/deployments", `e2e-v2-${chainId}.json`);
const e2eV2 = existsSync(e2eV2File) ? JSON.parse(readFileSync(e2eV2File, "utf8")) : undefined;
// End-to-end run of the ZK account (contracts/script/E2EZK.s.sol + scripts/e2e-zk.ts), only with a ZK deployment.
const e2eZkFile = join(root, "contracts/deployments", `e2e-zk-${chainId}.json`);
const e2eZk = zk && existsSync(e2eZkFile) ? JSON.parse(readFileSync(e2eZkFile, "utf8")) : undefined;

// Source verification on Sourcify (https://sourcify.dev), checked for every contract and implementation.
async function sourcify(address) {
  try {
    const res = await fetch(`https://sourcify.dev/server/v2/contract/${chainId}/${address}`);
    if (!res.ok) return null;
    const j = await res.json();
    return j.match ? { match: j.match, verifiedAt: j.verifiedAt } : null;
  } catch {
    return null;
  }
}
const allAddresses = [
  ...names.map((n) => src[n]),
  src.LatchAccountImplementation,
  src.LatchHybridImplementation,
  src.LatchControllerImplementation,
  src.LatchControllerV2Implementation,
  src.LatchZKAccountImplementation,
  e2eZk?.account,
  ...(e2eV2?.contracts ? Object.values(e2eV2.contracts) : []),
].filter(Boolean);
const verified = Object.fromEntries(
  (await Promise.all(allAddresses.map(async (a) => [a.toLowerCase(), await sourcify(a)]))).filter(([, v]) => v),
);

const out = JSON.parse(readFileSync(join(root, "src/contracts/deployments.json"), "utf8"));
out[network] = {
  chainId,
  deployedAt: minedAt ?? new Date().toISOString(),
  ...(deployer ? { deployer } : {}),
  contracts: Object.fromEntries(names.map((n) => [n, { address: src[n], ...(txs[src[n].toLowerCase()] ?? {}) }])),
  implementations: {
    LatchAccount: src.LatchAccountImplementation,
    LatchHybridAccount: src.LatchHybridImplementation,
    LatchController: src.LatchControllerImplementation,
    ...(src.LatchControllerV2Implementation ? { LatchControllerV2: src.LatchControllerV2Implementation } : {}),
    ...(src.LatchZKAccountImplementation ? { LatchZKAccount: src.LatchZKAccountImplementation } : {}),
  },
  ...(zk ? { zk: { programVKey: zk.programVKey } } : {}),
  ...(flag("demo") ? { demo: JSON.parse(flag("demo")) } : e2e?.demo ? { demo: e2e.demo } : out[network]?.demo ? { demo: out[network].demo } : {}),
  ...(Object.keys(verified).length ? { verified } : {}),
  ...(e2e ? { e2e } : {}),
  ...(e2eV2 ? { e2eV2 } : {}),
  ...(e2eZk ? { e2eZk } : {}),
};
writeFileSync(join(root, "src/contracts/deployments.json"), JSON.stringify(out, null, 2) + "\n");
console.log(`src/contracts/deployments.json: ${network} ← chain ${chainId}`);
