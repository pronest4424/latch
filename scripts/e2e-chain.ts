// End-to-end run of the real contracts through the SDK (digest → noble signature → calldata → chain).
// Local:   npx tsx scripts/e2e-chain.ts --rpc http://127.0.0.1:8545 --deployments contracts/deployments/31337.json --anvil
// Testnet: cast wallet decrypt-keystore … | npx tsx scripts/e2e-chain.ts --rpc <testnet> --deployments contracts/deployments/46630.json
// Mainnet: cast wallet decrypt-keystore … | npx tsx scripts/e2e-chain.ts --rpc https://rpc.mainnet.chain.robinhood.com --deployments contracts/deployments/4663.json
// Prints every tx hash and the ETH spent, and writes them to contracts/deployments/e2e-<chainid>.json (the evidence
// page shows that file after `node scripts/sync-deployments.mjs <network>`). The relayer key is read from stdin and
// never printed or written.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  formatEther,
  http,
  parseEther,
  toHex,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { accountDigest, controllerDigest, ACTION, opId as computeOpId, fingerprint } from "../src/lib/latch/digest";
import { keygen, signDigest } from "../src/lib/latch/pq";
import {
  accountAbi,
  accountFactoryAbi,
  controllerAbi,
  controllerFactoryAbi,
  encodeAccountExecute,
  encodeControllerExecute,
  encodeControllerQueue,
  encodeHybridExecute,
  hybridAbi,
  hybridFactoryAbi,
  mldsa44VerifierAbi,
} from "../src/lib/latch/abi";

const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) => (a.startsWith("--") ? [a.slice(2), all[i + 1]?.startsWith("--") || all[i + 1] === undefined ? "1" : all[i + 1]] : [])).filter((x) => x.length));
const rpc = args.rpc ?? "http://127.0.0.1:8545";
const dep = JSON.parse(readFileSync(args.deployments, "utf8")) as Record<string, Address>;
const anvil = args.anvil === "1";

async function relayerKey(): Promise<Hex> {
  if (anvil) return "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"; // anvil's public dev key #0
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  const m = /0x[0-9a-fA-F]{64}/.exec(Buffer.concat(chunks).toString());
  if (!m) throw new Error("No relayer key on stdin");
  return m[0] as Hex;
}

const pc = createPublicClient({ transport: http(rpc, { timeout: 60_000 }) });

async function main() {
  const relayer = privateKeyToAccount(await relayerKey());
  const chainId = await pc.getChainId();
  const wc = createWalletClient({ account: relayer, transport: http(rpc, { timeout: 60_000 }), chain: { id: chainId, name: "x", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpc] } } } });
  const start = await pc.getBalance({ address: relayer.address });
  const explorer = chainId === 46630 ? "https://explorer.testnet.chain.robinhood.com/tx/" : chainId === 4663 ? "https://robinhoodchain.blockscout.com/tx/" : "";
  const checks: { label: string; result: string }[] = [];
  const check = (label: string, result: string) => {
    checks.push({ label, result });
    console.log(`${label.padEnd(34)} ${result}`);
  };
  const receipts: { label: string; r: TransactionReceipt }[] = [];

  async function send(label: string, to: Address, data: Hex, value = BigInt(0)) {
    const hash = await wc.sendTransaction({ to, data, value, chain: undefined });
    const r = await pc.waitForTransactionReceipt({ hash, timeout: 120_000 });
    if (r.status !== "success") throw new Error(`${label} reverted: ${hash}`);
    receipts.push({ label, r });
    console.log(`${label.padEnd(34)} gas ${r.gasUsed.toString().padStart(9)}  ${explorer}${hash}`);
    return r;
  }

  const seed = (n: number, len: number) => new Uint8Array(len).fill(n);
  const k1 = keygen("ml-dsa-44", crypto.getRandomValues(seed(0, 32)));
  const k2 = keygen("ml-dsa-44", crypto.getRandomValues(seed(0, 32)));
  const ks = keygen("slh-dsa-sha2-128s", crypto.getRandomValues(seed(0, 48)));
  const pk1 = toHex(k1.publicKey);
  const salt = toHex(crypto.getRandomValues(seed(0, 32)));
  const dailyLimit = parseEther("0.001");

  // 0. on-chain verifier agrees with noble
  const probeDigest = toHex(crypto.getRandomValues(seed(0, 32)));
  const ok = await pc.readContract({
    address: dep.MLDSA44Verifier,
    abi: mldsa44VerifierAbi,
    functionName: "verify",
    args: [pk1, probeDigest, toHex(new TextEncoder().encode("latch/v1")), signDigest("ml-dsa-44", probeDigest, k1.secretKey)],
  });
  if (!ok) throw new Error("on-chain verifier rejected a noble signature");
  check("verifier eth_call", "ok");

  // 1. account
  const predicted = (await pc.readContract({ address: dep.LatchAccountFactory, abi: accountFactoryAbi, functionName: "predict", args: [pk1, "0x0000000000000000000000000000000000000000", BigInt(0), dailyLimit, salt] })) as Address;
  await send("account create", dep.LatchAccountFactory, encodeFunctionData({ abi: accountFactoryAbi, functionName: "create", args: [pk1, "0x0000000000000000000000000000000000000000", BigInt(0), dailyLimit, salt] }));
  const code = await pc.getCode({ address: predicted });
  if (!code || code === "0x") throw new Error("predicted address has no code");
  await send("fund account", predicted, "0x", parseEther("0.0004"));

  const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
  const calls = [{ target: relayer.address, value: parseEther("0.0001"), data: "0x" as Hex }];
  const nonce = (await pc.readContract({ address: predicted, abi: accountAbi, functionName: "nonce" })) as bigint;
  const d = accountDigest({ chainId, account: predicted, nonce, deadline, calls });
  const onchainDigest = await pc.readContract({ address: predicted, abi: accountAbi, functionName: "executeDigest", args: [calls, deadline] });
  if (onchainDigest !== d) throw new Error(`digest mismatch: sdk ${d} chain ${onchainDigest}`);
  check("digest matches contract", fingerprint(d));
  await send("account execute (ML-DSA)", predicted, encodeAccountExecute(calls, deadline, signDigest("ml-dsa-44", d, k1.secretKey)));

  // wrong key must be refused by simulation
  const d2 = accountDigest({ chainId, account: predicted, nonce: nonce + BigInt(1), deadline, calls });
  const bad = await pc.call({ account: relayer.address, to: predicted, data: encodeAccountExecute(calls, deadline, signDigest("ml-dsa-44", d2, k2.secretKey)) }).then(() => "accepted", () => "rejected");
  if (bad !== "rejected") throw new Error("account accepted a signature from the wrong key");
  check("wrong key", "rejected (simulation)");
  // over the daily limit must be refused
  const big = [{ target: relayer.address, value: parseEther("0.0011"), data: "0x" as Hex }];
  const dBig = accountDigest({ chainId, account: predicted, nonce: nonce + BigInt(1), deadline, calls: big });
  const over = await pc.call({ account: relayer.address, to: predicted, data: encodeAccountExecute(big, deadline, signDigest("ml-dsa-44", dBig, k1.secretKey)) }).then(() => "accepted", () => "rejected");
  if (over !== "rejected") throw new Error("account allowed spending above the daily limit");
  check("over daily limit", "rejected (simulation)");

  // 2. hybrid
  const slhPk = toHex(ks.publicKey);
  const hSalt = toHex(crypto.getRandomValues(seed(0, 32)));
  const hAddr = (await pc.readContract({ address: dep.LatchHybridFactory, abi: hybridFactoryAbi, functionName: "predict", args: [pk1, slhPk, "0x0000000000000000000000000000000000000000", BigInt(0), BigInt(0), hSalt] })) as Address;
  await send("hybrid create", dep.LatchHybridFactory, encodeFunctionData({ abi: hybridFactoryAbi, functionName: "create", args: [pk1, slhPk, "0x0000000000000000000000000000000000000000", BigInt(0), BigInt(0), hSalt] }));
  await send("fund hybrid", hAddr, "0x", parseEther("0.0002"));
  const hn = (await pc.readContract({ address: hAddr, abi: hybridAbi, functionName: "nonce" })) as bigint;
  const hd = accountDigest({ chainId, account: hAddr, nonce: hn, deadline, calls });
  await send("hybrid execute (ML-DSA + SLH-DSA)", hAddr, encodeHybridExecute(calls, deadline, signDigest("ml-dsa-44", hd, k1.secretKey), signDigest("slh-dsa-sha2-128s", hd, ks.secretKey)));

  // 3. controller (delay 1 h) holding a target that is just the account (self-test of queue/cancel)
  const cSalt = toHex(crypto.getRandomValues(seed(0, 32)));
  const delay = BigInt(3600);
  const ctrl = (await pc.readContract({ address: dep.LatchControllerFactory, abi: controllerFactoryAbi, functionName: "predict", args: [pk1, delay, cSalt] })) as Address;
  await send("controller create (1 h delay)", dep.LatchControllerFactory, encodeFunctionData({ abi: controllerFactoryAbi, functionName: "create", args: [pk1, delay, cSalt] }));
  const op = { target: relayer.address as Address, value: BigInt(0), data: "0x" as Hex, salt: toHex(crypto.getRandomValues(seed(0, 32))) };
  const id = computeOpId(op);
  const cn = (await pc.readContract({ address: ctrl, abi: controllerAbi, functionName: "nonce" })) as bigint;
  await send("controller queue", ctrl, encodeControllerQueue(op.target, op.value, op.data, op.salt, signDigest("ml-dsa-44", controllerDigest({ chainId, controller: ctrl, nonce: cn, action: ACTION.QUEUE, opId: id }), k1.secretKey)));
  const [status, eta] = (await pc.readContract({ address: ctrl, abi: controllerAbi, functionName: "getOp", args: [id] })) as [number, bigint];
  check("queued op", `status ${status}, eta ${new Date(Number(eta) * 1000).toISOString()}`);
  const early = await pc.call({ account: relayer.address, to: ctrl, data: encodeControllerExecute(op.target, op.value, op.data, op.salt) }).then(() => "accepted", () => "rejected");
  if (early !== "rejected") throw new Error("controller executed before its delay");
  check("execute before delay", "rejected (simulation)");
  if (anvil) {
    await pc.request({ method: "evm_increaseTime" as never, params: [3601] as never });
    await pc.request({ method: "evm_mine" as never, params: [] as never });
    await send("controller execute after delay", ctrl, encodeControllerExecute(op.target, op.value, op.data, op.salt));
  } else {
    check("controller execute", `waits until ${new Date(Number(eta) * 1000).toISOString()} (run the console or latchkit then)`);
  }

  const end = await pc.getBalance({ address: relayer.address });
  const gas = receipts.reduce((n, x) => n + x.r.gasUsed, BigInt(0));
  const fees = receipts.reduce((n, x) => n + x.r.gasUsed * x.r.effectiveGasPrice, BigInt(0));
  console.log(`\naccount ${predicted}\nhybrid  ${hAddr}\ncontrol ${ctrl}`);
  console.log(`${receipts.length} transactions, ${gas} gas, fees ${formatEther(fees)} ETH, relayer balance change ${formatEther(end - start)} ETH`);
  console.log(JSON.stringify({ demo: { account: predicted, hybrid: hAddr, controller: ctrl, queuedOp: id } }));
  if (!anvil) {
    const run = {
      chainId,
      ranAt: new Date().toISOString(),
      relayer: relayer.address,
      demo: { account: predicted, hybrid: hAddr, controller: ctrl, queuedOp: id, eta: Number(eta) },
      transactions: receipts.map(({ label, r }) => ({
        label,
        hash: r.transactionHash,
        block: Number(r.blockNumber),
        gasUsed: Number(r.gasUsed),
        feeWei: (r.gasUsed * r.effectiveGasPrice).toString(),
      })),
      checks,
      totals: { gas: Number(gas), feeWei: fees.toString() },
    };
    // Next to the deployment file it read (contracts/deployments/).
    const file = join(dirname(args.deployments), `e2e-${chainId}.json`);
    writeFileSync(file, JSON.stringify(run, null, 2) + "\n");
    console.log(`wrote ${file}`);
  }
}

main().catch((e) => {
  console.error(`e2e failed: ${(e as Error).message.split("\n")[0]}`);
  process.exit(1);
});
