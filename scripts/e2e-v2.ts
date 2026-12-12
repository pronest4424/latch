// End-to-end run of the v2 contracts on a live chain: LatchControllerV2 (cold key + break-glass pause) and
// LatchSafeGuard on a fresh Safe v1.4.1. This script makes the throwaway ML-DSA-44 test keys, signs every digest
// with the Latch SDK (and checks each against the chain before anything is sent), and records the result.
// The transactions themselves are sent by contracts/script/E2EV2.s.sol with the deployer's keystore.
//
//   npx tsx scripts/e2e-v2.ts keys   [--network testnet]   test keys (.keys/, git-ignored) + public inputs
//   (forge) E2EV2.s.sol setup()                             pausable target, controller v2, Safe, guard, setGuard
//   npx tsx scripts/e2e-v2.ts sign   [--network testnet]   queue, co-sign and pause signatures, checked on-chain
//   (forge) E2EV2.s.sol act()                               queue setColdKey, Safe transfer with the co-signature
//   (forge) E2EV2.s.sol finish()   after the 1 h delay      execute setColdKey, break-glass pause
//   npx tsx scripts/e2e-v2.ts record [--network testnet]   contracts/deployments/e2e-v2-<chainid>.json
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { createPublicClient, hexToBytes, http, keccak256, parseAbi, toHex, type Address, type Hex } from "viem";
import { ACTION, breakGlassDigest, controllerDigest, opId, safeGuardDigest, safeTxHash } from "../src/lib/latch/digest";
import { encodeSetColdKey } from "../src/lib/latch/abi";
import { keygen, signDigest, verifyDigest } from "../src/lib/latch/pq";
import { CHAINS, rpcUrl, type NetworkName } from "../src/lib/latch/chains";

const [cmd, ...rest] = process.argv.slice(2);
const network = (rest[rest.indexOf("--network") + 1] ?? "testnet") as NetworkName;
if (!["keys", "sign", "record"].includes(cmd ?? "")) throw new Error("usage: e2e-v2.ts keys|sign|record [--network testnet|mainnet]");
const chainId = CHAINS[network].id;
const client = createPublicClient({ chain: CHAINS[network], transport: http(rpcUrl(network)) });

const root = process.cwd();
const keysFile = join(root, ".keys", `e2e-v2-${chainId}.json`);
const dep = (kind: string) => join(root, "contracts", "deployments", `e2e-v2-${chainId}.${kind}.json`);
const readJson = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const SAFE_TRANSFER = BigInt("100000000000000"); // 0.0001 ETH, as in E2EV2.s.sol

type Keys = { hot: Hex; cold: Hex; guard: Hex };
function loadKeys() {
  const seeds = readJson(keysFile) as Keys;
  const k = (s: Hex) => keygen("ml-dsa-44", hexToBytes(s));
  return { hot: k(seeds.hot), cold: k(seeds.cold), guard: k(seeds.guard) };
}

async function main() {
  if (cmd === "keys") {
    if (!existsSync(keysFile)) {
      mkdirSync(join(root, ".keys"), { recursive: true });
      const seeds: Keys = { hot: toHex(randomBytes(32)), cold: toHex(randomBytes(32)), guard: toHex(randomBytes(32)) };
      writeFileSync(keysFile, JSON.stringify(seeds, null, 2) + "\n", { mode: 0o600 });
      console.log(`wrote ${keysFile} (throwaway test seeds, git-ignored)`);
    }
    const k = loadKeys();
    const inputs = {
      chainId,
      hotPk: toHex(k.hot.publicKey),
      coldPk: toHex(k.cold.publicKey),
      guardPk: toHex(k.guard.publicKey),
      controllerSalt: keccak256(toHex(`latch-e2e-v2-controller-${chainId}`)),
      coldKeySalt: keccak256(toHex(`latch-e2e-v2-cold-key-${chainId}`)),
    };
    writeFileSync(dep("inputs"), JSON.stringify(inputs, null, 2) + "\n");
    console.log(`wrote ${dep("inputs")}: hot ${k.hot.keyId.slice(0, 18)}…, cold ${k.cold.keyId.slice(0, 18)}…, guard ${k.guard.keyId.slice(0, 18)}…`);
    return;
  }

  if (cmd === "sign") {
    const k = loadKeys();
    const inputs = readJson(dep("inputs"));
    const st = readJson(dep("state")) as Record<string, Address>;
    const ctlAbi = parseAbi([
      "function nonce() view returns (uint256)",
      "function breakGlassNonce() view returns (uint256)",
      "function opDigest(uint8,bytes32) view returns (bytes32)",
      "function breakGlassDigest(address) view returns (bytes32)",
    ]);
    const safeAbi = parseAbi([
      "function nonce() view returns (uint256)",
      "function getTransactionHash(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,uint256) view returns (bytes32)",
    ]);
    const guardAbi = parseAbi(["function digestFor(bytes32,address,uint256) view returns (bytes32)"]);

    // 1. queue setColdKey on the controller, signed by the hot key
    const nonce = await client.readContract({ address: st.controller, abi: ctlAbi, functionName: "nonce" });
    const id = opId({ target: st.controller, value: BigInt(0), data: encodeSetColdKey(inputs.coldPk), salt: inputs.coldKeySalt });
    const queueDigest = controllerDigest({ chainId, controller: st.controller, nonce, action: ACTION.QUEUE, opId: id });
    const onchainQueue = await client.readContract({ address: st.controller, abi: ctlAbi, functionName: "opDigest", args: [ACTION.QUEUE, id] });
    if (onchainQueue !== queueDigest) throw new Error("queue digest differs from the controller's opDigest");

    // 2. Safe transfer at Safe nonce 1, co-signed by the guard key for the relayer
    const safeNonce = await client.readContract({ address: st.safe, abi: safeAbi, functionName: "nonce" });
    if (safeNonce !== BigInt(1)) throw new Error(`Safe nonce is ${safeNonce}, expected 1 (setGuard at 0)`);
    const txHash = safeTxHash({ chainId, safe: st.safe, tx: { to: st.relayer, value: SAFE_TRANSFER, data: "0x", nonce: safeNonce } });
    const onchainHash = await client.readContract({
      address: st.safe,
      abi: safeAbi,
      functionName: "getTransactionHash",
      args: [st.relayer, SAFE_TRANSFER, "0x", 0, BigInt(0), BigInt(0), BigInt(0), "0x0000000000000000000000000000000000000000", "0x0000000000000000000000000000000000000000", safeNonce],
    });
    if (onchainHash !== txHash) throw new Error("safeTxHash differs from Safe.getTransactionHash");
    const guardDigest = safeGuardDigest({ chainId, guard: st.guard, safe: st.safe, safeNonce, safeTxHash: txHash, executor: st.relayer });
    const onchainGuard = await client.readContract({ address: st.guard, abi: guardAbi, functionName: "digestFor", args: [txHash, st.relayer, safeNonce] });
    if (onchainGuard !== guardDigest) throw new Error("guard digest differs from LatchSafeGuard.digestFor");

    // 3. break-glass pause of the demo target, signed by the cold key
    const bgNonce = await client.readContract({ address: st.controller, abi: ctlAbi, functionName: "breakGlassNonce" });
    const pauseDigest = breakGlassDigest({ chainId, controller: st.controller, nonce: bgNonce, target: st.pausable });
    const onchainPause = await client.readContract({ address: st.controller, abi: ctlAbi, functionName: "breakGlassDigest", args: [st.pausable] });
    if (onchainPause !== pauseDigest) throw new Error("pause digest differs from breakGlassDigest");

    const queueSig = signDigest("ml-dsa-44", queueDigest, k.hot.secretKey);
    const guardSig = signDigest("ml-dsa-44", guardDigest, k.guard.secretKey);
    const pauseSig = signDigest("ml-dsa-44", pauseDigest, k.cold.secretKey);
    for (const [d, s, pk] of [[queueDigest, queueSig, k.hot], [guardDigest, guardSig, k.guard], [pauseDigest, pauseSig, k.cold]] as const) {
      if (!verifyDigest("ml-dsa-44", d, s, pk.publicKey)) throw new Error("self-check failed");
    }
    // the hot key must not be able to pause
    if (verifyDigest("ml-dsa-44", pauseDigest, signDigest("ml-dsa-44", pauseDigest, k.hot.secretKey), k.cold.publicKey)) throw new Error("hot key verifies as cold");

    writeFileSync(
      dep("inputs"),
      JSON.stringify({ ...inputs, queueOpId: id, queueDigest, queueSig, safeTxHash: txHash, guardDigest, guardSig, pauseDigest, pauseSig }, null, 2) + "\n",
    );
    console.log(`signed: queue ${queueDigest.slice(0, 12)}…, Safe co-sign ${guardDigest.slice(0, 12)}…, pause ${pauseDigest.slice(0, 12)}… (all equal to the on-chain views)`);
    return;
  }

  // record
  const inputs = readJson(dep("inputs"));
  const st = readJson(dep("state")) as Record<string, Address>;
  const labels: Record<string, string[]> = {
    setup: [
      "deploy demo pausable target (pauser = controller)",
      "create LatchControllerV2 (1 h delay)",
      "create Safe v1.4.1 (one owner)",
      "fund the Safe",
      "deploy LatchSafeGuard for the Safe",
      "Safe: setGuard (nonce 0)",
    ],
    act: ["queue setColdKey (hot ML-DSA-44 key)", "Safe transfer with owner + ML-DSA-44 co-signature (nonce 1)"],
    finish: ["execute setColdKey after the delay", "break-glass pause (cold ML-DSA-44 key, no timelock)"],
  };
  const transactions: { label: string; hash: string; block: number; gasUsed: number; feeWei: string }[] = [];
  for (const phase of ["setup", "act", "finish"]) {
    const f = join(root, "contracts", "broadcast", "E2EV2.s.sol", String(chainId), `${phase}-latest.json`);
    const run = readJson(f);
    run.receipts.forEach((r: { transactionHash: Hex; blockNumber: string; gasUsed: string; effectiveGasPrice: string; status: string }, i: number) => {
      if (Number(r.status) !== 1) throw new Error(`${phase} tx ${i} failed`);
      transactions.push({
        label: labels[phase][i] ?? `${phase} ${i + 1}`,
        hash: r.transactionHash,
        block: Number(r.blockNumber),
        gasUsed: Number(r.gasUsed),
        feeWei: (BigInt(r.gasUsed) * BigInt(r.effectiveGasPrice)).toString(),
      });
    });
  }
  const read = (address: Address, sig: string, args: unknown[] = []) =>
    client.readContract({ address, abi: parseAbi([sig]), functionName: sig.split(" ")[1].split("(")[0], args } as never) as Promise<unknown>;
  const guardSlot = keccak256(toHex("guard_manager.guard.address"));
  const guardOnSafe = await client.getStorageAt({ address: st.safe, slot: guardSlot });
  const checks = [
    { label: "demo target paused", result: String(await read(st.pausable, "function paused() view returns (bool)")) },
    { label: "cold key hash = keccak256(cold public key)", result: String((await read(st.controller, "function coldKeyHash() view returns (bytes32)")) === keccak256(inputs.coldPk)) },
    { label: "break-glass nonce", result: String(await read(st.controller, "function breakGlassNonce() view returns (uint256)")) },
    { label: "controller main nonce (queue only)", result: String(await read(st.controller, "function nonce() view returns (uint256)")) },
    { label: "Safe guard slot = LatchSafeGuard", result: String(`0x${guardOnSafe?.slice(26)}`.toLowerCase() === st.guard.toLowerCase()) },
    { label: "co-signature digest marked used", result: String(await read(st.guard, "function isUsed(bytes32) view returns (bool)", [inputs.guardDigest])) },
    { label: "Safe nonce", result: String(await read(st.safe, "function nonce() view returns (uint256)")) },
  ];
  const lastBlock = await client.getBlock({ blockNumber: BigInt(transactions[transactions.length - 1].block) });
  const out = {
    chainId,
    ranAt: new Date(Number(lastBlock.timestamp) * 1000).toISOString(),
    relayer: st.relayer,
    contracts: { controller: st.controller, pausable: st.pausable, safe: st.safe, guard: st.guard },
    transactions,
    checks,
    totals: {
      gas: transactions.reduce((n, t) => n + t.gasUsed, 0),
      feeWei: transactions.reduce((n, t) => n + BigInt(t.feeWei), BigInt(0)).toString(),
    },
  };
  const file = join(root, "contracts", "deployments", `e2e-v2-${chainId}.json`);
  writeFileSync(file, JSON.stringify(out, null, 2) + "\n");
  console.log(`wrote ${file}: ${transactions.length} txs, ${out.totals.gas} gas`);
  for (const c of checks) console.log(`  ${c.label}: ${c.result}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
