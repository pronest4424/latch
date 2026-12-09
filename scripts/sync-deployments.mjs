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

// Optional: tx hashes and blocks from the forge broadcast file.
const runFile = join(root, "contracts/broadcast/Deploy.s.sol", String(chainId), "run-latest.json");
const txs = {};
if (existsSync(runFile)) {
  const run = JSON.parse(readFileSync(runFile, "utf8"));
  for (const t of run.transactions ?? []) if (t.contractName && t.contractAddress) txs[t.contractAddress.toLowerCase()] = { tx: t.hash };
  for (const r of run.receipts ?? []) {
    const k = r.contractAddress?.toLowerCase();
    if (k && txs[k]) txs[k].block = Number(r.blockNumber);
  }
}

const out = JSON.parse(readFileSync(join(root, "src/contracts/deployments.json"), "utf8"));
out[network] = {
  chainId,
  deployedAt: new Date().toISOString(),
  contracts: Object.fromEntries(names.map((n) => [n, { address: src[n], ...(txs[src[n].toLowerCase()] ?? {}) }])),
  implementations: {
    LatchAccount: src.LatchAccountImplementation,
    LatchHybridAccount: src.LatchHybridImplementation,
    LatchController: src.LatchControllerImplementation,
  },
  ...(flag("demo") ? { demo: JSON.parse(flag("demo")) } : out[network]?.demo ? { demo: out[network].demo } : {}),
};
writeFileSync(join(root, "src/contracts/deployments.json"), JSON.stringify(out, null, 2) + "\n");
console.log(`src/contracts/deployments.json: ${network} ← chain ${chainId}`);
