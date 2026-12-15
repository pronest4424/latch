// End-to-end run of LatchZKAccount on a live chain (see contracts/script/E2EZK.s.sol for the order of steps).
// This script makes the throwaway ML-DSA-44 test key, signs both operations with the Latch SDK (checking each
// digest against the chain first), writes the prover input for the zk-mldsa-proof workflow, checks the returned
// proof with an eth_call before anything is sent, and records the result.
//
//   npx tsx scripts/e2e-zk.ts keys   [--network testnet]          test key (.keys/, git-ignored) + public inputs
//   (forge) E2EZK.s.sol setup()                                   create the account (proofs on), fund it
//   npx tsx scripts/e2e-zk.ts sign   [--network testnet]          ops file + research/zk-mldsa-groth16/inputs/zk-account-<id>.json
//   (workflow) zk-mldsa-proof, stage groth16, input inputs/zk-account-<id>.json
//   npx tsx scripts/e2e-zk.ts proof <proof.json> [--network ..]   verify the proof on-chain (eth_call), add it to the ops file
//   (forge) E2EZK.s.sol act()                                     executeWithProof (nonce 0), execute (nonce 1)
//   npx tsx scripts/e2e-zk.ts record [--network testnet]          contracts/deployments/e2e-zk-<id>.json
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { createPublicClient, hexToBytes, http, keccak256, parseAbi, toHex, type Address, type Hex } from "viem";
import { accountDigest } from "../src/lib/latch/digest";
import { keygen, signDigest, verifyDigest } from "../src/lib/latch/pq";
import { CHAINS, rpcUrl, type NetworkName } from "../src/lib/latch/chains";

const [cmd, ...rest] = process.argv.slice(2);
const flag = (name: string) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined);
const network = (flag("--network") ?? "testnet") as NetworkName;
if (!["keys", "sign", "proof", "record"].includes(cmd ?? "")) {
  throw new Error("usage: e2e-zk.ts keys|sign|proof <file>|record [--network testnet|mainnet]");
}
const chainId = CHAINS[network].id;
const client = createPublicClient({ chain: CHAINS[network], transport: http(rpcUrl(network)) });

const root = process.cwd();
const keysFile = join(root, ".keys", `e2e-zk-${chainId}.json`);
const dep = (kind: string) => join(root, "contracts", "deployments", `e2e-zk-${chainId}.${kind}.json`);
const proverInput = join(root, "research", "zk-mldsa-groth16", "inputs", `zk-account-${chainId}.json`);
const readJson = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const SEND = BigInt("50000000000000"); // 0.00005 ETH to the relayer, in both operations
const DEADLINE_DAYS = 7; // room for proving and review between sign and act

const accountAbi = parseAbi([
  "function nonce() view returns (uint256)",
  "function keyHash() view returns (bytes32)",
  "function proofsEnabled() view returns (bool)",
  "function proofVerifier() view returns (address)",
  "function executeDigest((address target,uint256 value,bytes data)[] calls,uint64 deadline) view returns (bytes32)",
]);
const proofVerifierAbi = parseAbi([
  "function verifyProof(bytes32 keyHash,bytes32 digest,bytes proof) view returns (bool)",
  "function PROGRAM_VKEY() view returns (bytes32)",
]);

function loadKey() {
  const { seed } = readJson(keysFile) as { seed: Hex };
  return keygen("ml-dsa-44", hexToBytes(seed));
}

async function main() {
  if (cmd === "keys") {
    if (!existsSync(keysFile)) {
      mkdirSync(join(root, ".keys"), { recursive: true });
      writeFileSync(keysFile, JSON.stringify({ seed: toHex(randomBytes(32)) }, null, 2) + "\n", { mode: 0o600 });
      console.log(`wrote ${keysFile} (throwaway test seed, git-ignored)`);
    }
    const k = loadKey();
    const inputs = { chainId, pk: toHex(k.publicKey), keyHash: k.keyId, salt: keccak256(toHex(`latch-e2e-zk-${chainId}`)) };
    writeFileSync(dep("inputs"), JSON.stringify(inputs, null, 2) + "\n");
    console.log(`wrote ${dep("inputs")}: key ${k.keyId.slice(0, 18)}…`);
    return;
  }

  if (cmd === "sign") {
    const k = loadKey();
    const st = readJson(dep("state")) as { account: Address; relayer: Address };
    const nonce = await client.readContract({ address: st.account, abi: accountAbi, functionName: "nonce" });
    if (nonce !== BigInt(0)) throw new Error(`account nonce is ${nonce}, expected 0`);
    if ((await client.readContract({ address: st.account, abi: accountAbi, functionName: "keyHash" })) !== k.keyId) {
      throw new Error("account key differs from the test key");
    }
    const block = await client.getBlock();
    const deadline = block.timestamp + BigInt(DEADLINE_DAYS * 86400);
    const calls = [{ target: st.relayer, value: SEND, data: "0x" as Hex }];

    const d0 = accountDigest({ chainId, account: st.account, nonce: 0, deadline, calls });
    const d1 = accountDigest({ chainId, account: st.account, nonce: 1, deadline, calls });
    const onchain = await client.readContract({ address: st.account, abi: accountAbi, functionName: "executeDigest", args: [calls, deadline] });
    if (onchain !== d0) throw new Error("digest 0 differs from the account's executeDigest");

    const sig0 = signDigest("ml-dsa-44", d0, k.secretKey);
    const sig1 = signDigest("ml-dsa-44", d1, k.secretKey);
    if (!verifyDigest("ml-dsa-44", d0, sig0, k.publicKey) || !verifyDigest("ml-dsa-44", d1, sig1, k.publicKey)) {
      throw new Error("local verify failed");
    }

    const ops = {
      chainId,
      account: st.account,
      relayer: st.relayer,
      deadline: Number(deadline),
      proofOp: { nonce: 0, to: st.relayer, value: SEND.toString(), digest: d0, proof: null as Hex | null },
      signatureOp: { nonce: 1, to: st.relayer, value: SEND.toString(), digest: d1, sig: sig1 },
    };
    writeFileSync(dep("ops"), JSON.stringify(ops, null, 2) + "\n");
    mkdirSync(join(root, "research", "zk-mldsa-groth16", "inputs"), { recursive: true });
    // The prover input holds the signature over digest 0: it is what the proof replaces, so it never goes on-chain.
    writeFileSync(proverInput, JSON.stringify({ chainId, account: st.account, nonce: 0, pk: toHex(k.publicKey), digest: d0, sig: sig0 }, null, 2) + "\n");
    console.log(`wrote ${dep("ops")} (deadline ${new Date(Number(deadline) * 1000).toISOString()})`);
    console.log(`wrote ${proverInput}: digest ${d0}`);
    return;
  }

  if (cmd === "proof") {
    const file = rest[0];
    if (!file || file.startsWith("--")) throw new Error("usage: e2e-zk.ts proof <proof.json>");
    const p = readJson(file) as { vkey: Hex; pk: Hex; digest: Hex; publicValues: Hex; proof: Hex; proveSeconds?: number; prover?: string };
    const ops = readJson(dep("ops"));
    if (p.digest !== ops.proofOp.digest) throw new Error("proof is for another digest");
    const keyHash = keccak256(p.pk);
    const verifier = await client.readContract({ address: ops.account, abi: accountAbi, functionName: "proofVerifier" });
    const vkey = await client.readContract({ address: verifier, abi: proofVerifierAbi, functionName: "PROGRAM_VKEY" });
    if (vkey !== p.vkey) throw new Error(`proof vkey ${p.vkey} != verifier vkey ${vkey}`);
    const ok = await client.readContract({ address: verifier, abi: proofVerifierAbi, functionName: "verifyProof", args: [keyHash, p.digest, p.proof] });
    if (!ok) throw new Error("the deployed verifier rejects the proof");
    ops.proofOp.proof = p.proof;
    ops.proofOp.proofBytes = (p.proof.length - 2) / 2;
    ops.proofOp.proveSeconds = p.proveSeconds ?? null;
    ops.proofOp.prover = p.prover ?? null;
    writeFileSync(dep("ops"), JSON.stringify(ops, null, 2) + "\n");
    console.log(`proof accepted by ${verifier} (eth_call); added to ${dep("ops")}`);
    return;
  }

  // record
  const ops = readJson(dep("ops"));
  const st = readJson(dep("state"));
  const labels: Record<string, string[]> = {
    setup: ["create LatchZKAccount (proofs on, guardian = relayer)", "fund the account"],
    act: ["executeWithProof: SP1 Groth16 proof (nonce 0)", "execute: ML-DSA-44 signature checked on-chain (nonce 1)"],
  };
  const transactions: { label: string; hash: string; block: number; gasUsed: number; calldataBytes: number; feeWei: string }[] = [];
  for (const phase of ["setup", "act"]) {
    const run = readJson(join(root, "contracts", "broadcast", "E2EZK.s.sol", String(chainId), `${phase}-latest.json`));
    for (const [i, r] of (run.receipts as { transactionHash: Hex; blockNumber: string; gasUsed: string; effectiveGasPrice: string; status: string }[]).entries()) {
      if (Number(r.status) !== 1) throw new Error(`${phase} tx ${i} failed`);
      const tx = await client.getTransaction({ hash: r.transactionHash });
      transactions.push({
        label: labels[phase][i] ?? `${phase} ${i + 1}`,
        hash: r.transactionHash,
        block: Number(r.blockNumber),
        gasUsed: Number(r.gasUsed),
        calldataBytes: (tx.input.length - 2) / 2,
        feeWei: (BigInt(r.gasUsed) * BigInt(r.effectiveGasPrice)).toString(),
      });
    }
  }
  const [proofTx, sigTx] = transactions.slice(-2);
  const nonce = await client.readContract({ address: ops.account, abi: accountAbi, functionName: "nonce" });
  const out = {
    chainId,
    ranAt: new Date(Number((await client.getBlock({ blockNumber: BigInt(sigTx.block) })).timestamp) * 1000).toISOString(),
    relayer: st.relayer,
    account: ops.account,
    proof: { bytes: ops.proofOp.proofBytes, proveSeconds: ops.proofOp.proveSeconds, prover: ops.proofOp.prover },
    transactions,
    comparison: {
      proofPathGas: proofTx.gasUsed,
      signaturePathGas: sigTx.gasUsed,
      ratio: Math.round((sigTx.gasUsed / proofTx.gasUsed) * 10) / 10,
    },
    checks: [{ label: "account nonce after both ops", result: String(nonce) }],
  };
  const file = join(root, "contracts", "deployments", `e2e-zk-${chainId}.json`);
  writeFileSync(file, JSON.stringify(out, null, 2) + "\n");
  console.log(`wrote ${file}: proof path ${proofTx.gasUsed} gas, signature path ${sigTx.gasUsed} gas (${out.comparison.ratio}x)`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
