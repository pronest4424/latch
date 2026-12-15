// Read-only demo of a LatchZKAccount: everything printed is read from the chain while it runs.
// Shows the two real transactions of the e2e run (contracts/deployments/e2e-zk-<chainid>.json) side by side and
// re-checks the proof live with eth_call: the real proof passes, the same proof with one bit flipped fails.
// Sends nothing and needs no key.
//
//   npx tsx scripts/demo/zk-account.ts [--network mainnet|testnet]
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, formatEther, http, keccak256, parseAbi, type Address, type Hex } from "viem";
import { CHAINS, explorer, rpcUrl, type NetworkName } from "../../src/lib/latch/chains";

const args = process.argv.slice(2);
const network = (args.includes("--network") ? args[args.indexOf("--network") + 1] : "mainnet") as NetworkName;
const chain = CHAINS[network];
const pc = createPublicClient({ chain, transport: http(rpcUrl(network), { timeout: 30_000, retryCount: 2 }) });
const root = process.cwd();
const read = (p: string) => JSON.parse(readFileSync(join(root, p), "utf8"));

const C = { dim: "\x1b[2m", b: "\x1b[1m", g: "\x1b[32m", r: "\x1b[31m", y: "\x1b[33m", c: "\x1b[36m", x: "\x1b[0m" };
const short = (h: string, n = 4) => `${h.slice(0, 2 + n)}…${h.slice(-n)}`;
const row = (k: string, v: string, note = "") => console.log(`  ${C.dim}${k.padEnd(11)}${C.x} ${v}${note ? `  ${C.dim}${note}${C.x}` : ""}`);
const n = (x: number | bigint) => Number(x).toLocaleString("en-US");

const accountAbi = parseAbi([
  "function keyHash() view returns (bytes32)",
  "function proofsEnabled() view returns (bool)",
  "function proofVerifier() view returns (address)",
  "function nonce() view returns (uint256)",
]);
const verifierAbi = parseAbi([
  "function verifyProof(bytes32 keyHash, bytes32 digest, bytes proof) view returns (bool)",
  "function PROGRAM_VKEY() view returns (bytes32)",
  "function SP1_VERIFIER() view returns (address)",
]);
const sp1Abi = parseAbi(["function VERSION() view returns (string)"]);

async function main() {
  const rec = read(`contracts/deployments/e2e-zk-${chain.id}.json`);
  const ops = read(`contracts/deployments/e2e-zk-${chain.id}.ops.json`);
  const account = rec.account as Address;
  const [proofTx, sigTx] = (rec.transactions as { hash: Hex; label: string }[]).slice(-2);

  console.log(`${C.b}LatchZKAccount on ${chain.name}${network === "mainnet" ? " Mainnet" : ""} (${chain.id})${C.x}`);
  const [keyHash, enabled, verifier, nonce] = await Promise.all([
    pc.readContract({ address: account, abi: accountAbi, functionName: "keyHash" }),
    pc.readContract({ address: account, abi: accountAbi, functionName: "proofsEnabled" }),
    pc.readContract({ address: account, abi: accountAbi, functionName: "proofVerifier" }),
    pc.readContract({ address: account, abi: accountAbi, functionName: "nonce" }),
  ]);
  row("account", account, `ML-DSA-44 key ${short(keyHash)} · proofs ${enabled ? "on" : "off"} · nonce ${nonce}`);
  const [vkey, sp1] = await Promise.all([
    pc.readContract({ address: verifier, abi: verifierAbi, functionName: "PROGRAM_VKEY" }),
    pc.readContract({ address: verifier, abi: verifierAbi, functionName: "SP1_VERIFIER" }),
  ]);
  const version = await pc.readContract({ address: sp1, abi: sp1Abi, functionName: "VERSION" });
  row("verifier", short(verifier), `SP1 Groth16 ${version} · program vkey ${short(vkey)}`);
  row("operation", `send ${formatEther(BigInt(ops.proofOp.value))} ETH → ${short(ops.relayer as string)}`, "same transfer, twice");
  console.log("");

  const show = async (hash: Hex) => {
    const [r, tx] = await Promise.all([pc.getTransactionReceipt({ hash }), pc.getTransaction({ hash })]);
    row("tx", hash);
    const ok = r.status === "success";
    row("result", `${ok ? `${C.g}✓` : `${C.r}✗`} ${r.status}${C.x} · block ${n(r.blockNumber)} · ${C.b}${n(r.gasUsed)} gas${C.x}`, `${n((tx.input.length - 2) / 2)} bytes calldata`);
    return r.gasUsed;
  };

  console.log(`${C.y}A  ML-DSA-44 signature, verified on-chain${C.x}  ${C.dim}execute() · nonce 1${C.x}`);
  row("signature", "2,420 bytes, checked by MLDSA44Verifier in Solidity");
  const sigGas = await show(sigTx.hash);
  console.log("");

  console.log(`${C.c}B  ZK proof that the signature verified${C.x}  ${C.dim}executeWithProof() · nonce 0${C.x}`);
  const proof = ops.proofOp.proof as Hex;
  const digest = ops.proofOp.digest as Hex;
  const mins = ops.proofOp.proveSeconds ? ` · proved in ${Math.round(ops.proofOp.proveSeconds / 60)} min` : "";
  row("proof", `${(proof.length - 2) / 2} bytes, SP1 Groth16${mins}`);
  const good = await pc.readContract({ address: verifier, abi: verifierAbi, functionName: "verifyProof", args: [keyHash, digest, proof] });
  row("check", `verifyProof(key, digest, proof) → ${good ? `${C.g}true${C.x}` : `${C.r}false${C.x}`}`, "eth_call, live");
  const last = parseInt(proof.slice(-2), 16) ^ 1;
  const bad = (proof.slice(0, -2) + last.toString(16).padStart(2, "0")) as Hex;
  const tampered = await pc.readContract({ address: verifier, abi: verifierAbi, functionName: "verifyProof", args: [keyHash, digest, bad] });
  row("tampered", `same proof, one bit flipped → ${tampered ? `${C.g}true${C.x}` : `${C.r}false${C.x}`}`, "eth_call, live");
  if (keccak256(proof) === keccak256(bad)) throw new Error("tamper failed");
  const proofGas = await show(proofTx.hash);
  console.log("");

  console.log(`${C.b}=> ${(Number(sigGas) / Number(proofGas)).toFixed(1)}x less gas with the proof${C.x}  ${C.dim}${n(proofGas)} vs ${n(sigGas)}${C.x}`);
  row("explorer", explorer(network, "tx", proofTx.hash));
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
