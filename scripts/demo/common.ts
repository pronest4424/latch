// Shared helpers for the testnet demo scripts (scripts/demo/*.ts). Testnet only.
//
// The demo wallet is a throwaway ECDSA key made here and kept in .keys/demo-<chainid>.json (git-ignored, mode 600),
// with a seed for the demo Safe guard's ML-DSA-44 key. Public addresses go to contracts/deployments/demo-<chainid>.json.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { createPublicClient, createWalletClient, encodePacked, hexToBytes, http, parseAbi, toHex, type Abi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { CHAINS, explorer, rpcUrl } from "../../src/lib/latch/chains";
import { keygen } from "../../src/lib/latch/pq";

export const network = "testnet" as const;
export const chain = CHAINS[network];
export const root = process.cwd();
const keysFile = join(root, ".keys", `demo-${chain.id}.json`);
export const stateFile = join(root, "contracts", "deployments", `demo-${chain.id}.json`);

type DemoKeys = { wallet: Hex; guardSeed: Hex };

export function demoKeys(create = false): DemoKeys {
  if (!existsSync(keysFile)) {
    if (!create) throw new Error(`No demo keys: run "npx tsx scripts/demo/setup.ts wallet" first.`);
    mkdirSync(join(root, ".keys"), { recursive: true });
    const k: DemoKeys = { wallet: toHex(randomBytes(32)), guardSeed: toHex(randomBytes(32)) };
    writeFileSync(keysFile, JSON.stringify(k, null, 2) + "\n", { mode: 0o600 });
  }
  return JSON.parse(readFileSync(keysFile, "utf8")) as DemoKeys;
}

export const pc = createPublicClient({ chain, transport: http(rpcUrl(network), { timeout: 30_000, retryCount: 2 }) });

export function demoWallet() {
  const account = privateKeyToAccount(demoKeys().wallet);
  return { account, wc: createWalletClient({ account, chain, transport: http(rpcUrl(network), { timeout: 30_000 }) }) };
}

export function guardKey() {
  return keygen("ml-dsa-44", hexToBytes(demoKeys().guardSeed));
}

export function readState(): Record<string, string> {
  return existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : {};
}

export function writeState(patch: Record<string, string>) {
  const next = { chainId: String(chain.id), ...readState(), ...patch };
  writeFileSync(stateFile, JSON.stringify(next, null, 2) + "\n");
  return next;
}

export function e2eV2State(): { controller: Address; pausable: Address; safe: Address; guard: Address } {
  return JSON.parse(readFileSync(join(root, "contracts", "deployments", `e2e-v2-${chain.id}.state.json`), "utf8"));
}

export function deployment(name: string): Address {
  const d = JSON.parse(readFileSync(join(root, "src", "contracts", "deployments.json"), "utf8"))[network];
  const a = d.contracts?.[name]?.address ?? d.implementations?.[name];
  if (!a) throw new Error(`No ${name} in the ${network} deployment record.`);
  return a;
}

export function artifact(name: string): { abi: Abi; bytecode: Hex } {
  const j = JSON.parse(readFileSync(join(root, "contracts", "out", `${name}.sol`, `${name}.json`), "utf8"));
  return { abi: j.abi, bytecode: j.bytecode.object };
}

export const tx = (hash: string) => explorer(network, "tx", hash);
export const addr = (a: string) => explorer(network, "address", a);
export const short = (a: string, n = 4) => `${a.slice(0, 2 + n)}…${a.slice(-n)}`;
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Terminal colours (the recordings render these).
const esc = (code: string) => (s: string | number) => `\x1b[${code}m${s}\x1b[0m`;
export const c = { bold: esc("1"), dim: esc("2"), red: esc("31"), green: esc("32"), amber: esc("33"), blue: esc("34"), cyan: esc("36") };

/** One aligned "label  value" line. */
export function row(label: string, value: string) {
  console.log(`  ${c.dim(label.padEnd(12))}${value}`);
}

export const safeAbi = parseAbi([
  "function setup(address[] owners, uint256 threshold, address to, bytes data, address fallbackHandler, address paymentToken, uint256 payment, address paymentReceiver)",
  "function execTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures) payable returns (bool)",
  "function nonce() view returns (uint256)",
  "function getOwners() view returns (address[])",
  "function getThreshold() view returns (uint256)",
]);
/** A Safe "pre-validated" signature: valid when the owner itself sends execTransaction. */
export const ownerSig = (owner: Address): Hex => encodePacked(["bytes32", "bytes32", "uint8"], [toHex(BigInt(owner), { size: 32 }), toHex(0, { size: 32 }), 1]);
