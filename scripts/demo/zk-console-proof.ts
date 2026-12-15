// Read-only replay of a proof requested from the Latch console: everything printed is read live while it runs, from the
// site's API (the job), GitHub's API (the prover run), and the chain (the proof check and the transaction).
// Sends nothing and needs no key. Defaults to the production end-to-end run in contracts/deployments/e2e-zk-4663.console-job.json.
//
//   npx tsx scripts/demo/zk-console-proof.ts [--job <id>] [--tx <hash>] [--site https://www.latchlabs.tech]
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, formatEther, http, parseAbi, type Address, type Hex } from "viem";
import { CHAINS, explorer, rpcUrl } from "../../src/lib/latch/chains";
import { fingerprint } from "../../src/lib/latch/digest";

const args = process.argv.slice(2);
const flag = (k: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const rec = JSON.parse(readFileSync(join(process.cwd(), "contracts/deployments/e2e-zk-4663.console-job.json"), "utf8"));
const jobId = flag("--job") ?? rec.job.id;
const txHash = (flag("--tx") ?? rec.sent.tx) as Hex;
const site = flag("--site") ?? "https://www.latchlabs.tech";
const runUrl: string = rec.workflowRun;
const network = "mainnet" as const;
const chain = CHAINS[network];
const pc = createPublicClient({ chain, transport: http(rpcUrl(network), { timeout: 30_000, retryCount: 2 }) });

const C = { dim: "\x1b[2m", b: "\x1b[1m", g: "\x1b[32m", r: "\x1b[31m", y: "\x1b[33m", c: "\x1b[36m", x: "\x1b[0m" };
const short = (h: string, n = 4) => `${h.slice(0, 2 + n)}…${h.slice(-n)}`;
const row = (k: string, v: string, note = "") => console.log(`  ${C.dim}${k.padEnd(10)}${C.x} ${v}${note ? `  ${C.dim}${note}${C.x}` : ""}`);
const step = (i: number, t: string, note = "") => console.log(`${C.y}${i}${C.x}  ${C.b}${t}${C.x}${note ? `  ${C.dim}${note}${C.x}` : ""}`);
const n = (x: number | bigint) => Number(x).toLocaleString("en-US");
const mins = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 60_000);

const accountAbi = parseAbi([
  "function proofsEnabled() view returns (bool)",
  "function proofVerifier() view returns (address)",
  "function keyHash() view returns (bytes32)",
]);
const verifierAbi = parseAbi(["function verifyProof(bytes32 keyHash, bytes32 digest, bytes proof) view returns (bool)"]);

async function main() {
  console.log(`${C.b}A proof requested from the Latch console, ${chain.name} Mainnet (${chain.id})${C.x}`);
  const job = (await (await fetch(`${site}/api/zk-proofs/${jobId}`)).json()) as {
    id: string;
    account: Address;
    calls: { target: Address; value: string }[];
    nonce: string;
    digest: Hex;
    status: string;
    proof: Hex;
    proveSeconds: number;
    createdAt: string;
    updatedAt: string;
  };
  row("request", job.id, `GET ${site.replace("https://", "")}/api/zk-proofs/<id> → ${job.status}`);
  row("operation", `send ${formatEther(BigInt(job.calls[0].value))} ETH → ${short(job.calls[0].target)}`, `account ${short(job.account)} · nonce ${job.nonce}`);
  console.log("");

  step(1, "Signed in the browser", "ML-DSA-44, nothing sent");
  row("words", fingerprint(job.digest));
  step(2, "Checked on-chain by the server", "official ZK account, proofs on, digest at the nonce, signature");
  step(3, "Proved on GitHub Actions");
  const run = (await (await fetch(runUrl.replace("https://github.com/", "https://api.github.com/repos/"), { headers: { accept: "application/vnd.github+json" } })).json()) as {
    run_number: number;
    conclusion: string;
    name: string;
  };
  row("run", `zk-account-proof #${run.run_number} → ${run.conclusion === "success" ? `${C.g}${run.conclusion}${C.x}` : run.conclusion}`, `proved in ${Math.round(job.proveSeconds / 60)} min`);
  step(4, "Proof back, checked again", `${(job.proof.length - 2) / 2} bytes`);
  const [verifier, keyHash, on] = await Promise.all([
    pc.readContract({ address: job.account, abi: accountAbi, functionName: "proofVerifier" }),
    pc.readContract({ address: job.account, abi: accountAbi, functionName: "keyHash" }),
    pc.readContract({ address: job.account, abi: accountAbi, functionName: "proofsEnabled" }),
  ]);
  const good = await pc.readContract({ address: verifier, abi: verifierAbi, functionName: "verifyProof", args: [keyHash, job.digest, job.proof] });
  row("check", `verifyProof → ${good ? `${C.g}true${C.x}` : `${C.r}false${C.x}`}`, `eth_call, live · proofs ${on ? "on" : "off"}`);
  const bad = (job.proof.slice(0, -2) + ((parseInt(job.proof.slice(-2), 16) ^ 1) & 0xff).toString(16).padStart(2, "0")) as Hex;
  const tampered = await pc.readContract({ address: verifier, abi: verifierAbi, functionName: "verifyProof", args: [keyHash, job.digest, bad] });
  row("tampered", `one bit flipped → ${tampered ? `${C.g}true${C.x}` : `${C.r}false${C.x}`}`, "eth_call, live");
  step(5, "Sent by a wallet", "executeWithProof");
  const [r, tx] = await Promise.all([pc.getTransactionReceipt({ hash: txHash }), pc.getTransaction({ hash: txHash })]);
  const block = await pc.getBlock({ blockNumber: r.blockNumber });
  row("tx", txHash);
  row("result", `${r.status === "success" ? `${C.g}✓ success${C.x}` : `${C.r}✗ ${r.status}${C.x}`} · block ${n(r.blockNumber)} · ${C.b}${n(r.gasUsed)} gas${C.x}`, `${n((tx.input.length - 2) / 2)} bytes calldata`);
  console.log("");
  const sentAt = new Date(Number(block.timestamp) * 1000).toISOString();
  console.log(`${C.b}=> ${mins(job.createdAt, job.updatedAt)} min from request to proof, ${mins(job.createdAt, sentAt)} min to the transaction${C.x}`);
  row("explorer", explorer(network, "tx", txHash));
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
