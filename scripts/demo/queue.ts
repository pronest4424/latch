// Recorded demo: queue a change on the testnet LatchControllerV2 (from the v2 end-to-end run), signed by its
// ML-DSA-44 key and relayed by the demo wallet. The watchtower then alerts on the Queued event.
//
//   npx tsx scripts/demo/queue.ts [--fee 30] [--pace 600] [--json out.json]
// The change is DemoOwnable.setFee(fee): the controller owns DemoOwnable after the migration demo, so the change
// could run once the controller's 1-hour delay has passed. The digest is checked against the chain before signing.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { decodeEventLog, encodeFunctionData, hexToBytes, parseAbi, toHex, type Address, type Hex } from "viem";
import { latchControllerAbi } from "../../src/contracts/abis";
import { encodeControllerQueue } from "../../src/lib/latch/abi";
import { ACTION, controllerDigest, fingerprint, opId } from "../../src/lib/latch/digest";
import { keygen, signDigest } from "../../src/lib/latch/pq";
import { c, chain, demoWallet, e2eV2State, pc, readState, root, row, short, sleep, tx } from "./common";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const PACE = Number(arg("--pace") ?? 0);
const FEE = BigInt(arg("--fee") ?? 30);
const beat = () => sleep(PACE);
const utc = (s: number | bigint) => new Date(Number(s) * 1000).toISOString().slice(11, 19) + " UTC";

async function main() {
  const controller = e2eV2State().controller;
  const ownable = readState().ownable as Address;
  if (!ownable) throw new Error('Run "npx tsx scripts/demo/setup.ts ownable" first.');
  const seeds = JSON.parse(readFileSync(join(root, ".keys", `e2e-v2-${chain.id}.json`), "utf8")) as { hot: Hex };
  const hot = keygen("ml-dsa-44", hexToBytes(seeds.hot));
  const { account, wc } = demoWallet();
  const ctl = parseAbi(["function nonce() view returns (uint256)", "function opDigest(uint8,bytes32) view returns (bytes32)", "function delay() view returns (uint64)"]);

  const data = encodeFunctionData({ abi: parseAbi(["function setFee(uint256)"]), functionName: "setFee", args: [FEE] });
  const salt = toHex(randomBytes(32));
  const [nonce, delay] = await Promise.all([
    pc.readContract({ address: controller, abi: ctl, functionName: "nonce" }),
    pc.readContract({ address: controller, abi: ctl, functionName: "delay" }),
  ]);
  console.log(c.bold(`Latch controller v2 on ${chain.name} (${chain.id})`));
  row("controller", `${controller}  ${c.dim(`ML-DSA-44 key · ${Number(delay) / 3600} h delay`)}`);
  row("change", `DemoOwnable ${short(ownable)} · setFee(${FEE})`);
  await beat();

  const id = opId({ target: ownable, value: BigInt(0), data, salt });
  const digest = controllerDigest({ chainId: chain.id, controller, nonce, action: ACTION.QUEUE, opId: id });
  const onchain = await pc.readContract({ address: controller, abi: ctl, functionName: "opDigest", args: [ACTION.QUEUE, id] });
  if (onchain !== digest) throw new Error("digest differs from the controller's opDigest");
  row("digest", `${short(digest, 8)}  ${c.green("= controller.opDigest() on-chain")}`);
  row("words", fingerprint(digest));
  const sig = signDigest("ml-dsa-44", digest, hot.secretKey);
  row("sign", `ML-DSA-44 · ${(sig.length - 2) / 2}-byte signature`);
  await beat();

  row("relay", `queue() from ${short(account.address)} ${c.dim("(an ordinary wallet: it only pays gas)")}`);
  const hash = await wc.sendTransaction({ to: controller, data: encodeControllerQueue(ownable, BigInt(0), data, salt, sig) });
  row("tx", hash);
  const r = await pc.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`queue ${hash} reverted`);
  const block = await pc.getBlock({ blockNumber: r.blockNumber });
  let eta = BigInt(0);
  for (const l of r.logs) {
    try {
      const ev = decodeEventLog({ abi: latchControllerAbi, data: l.data, topics: l.topics });
      if (ev.eventName === "Queued") eta = (ev.args as { eta: bigint }).eta;
    } catch {}
  }
  row("confirmed", `${c.green(c.bold("✓"))} block ${r.blockNumber} at ${utc(block.timestamp)}`);
  row("event", `${c.bold("Queued")} · opId ${short(id, 6)} · can run after ${utc(eta)}`);
  row("explorer", tx(hash));
  const json = arg("--json");
  if (json)
    writeFileSync(
      json,
      JSON.stringify({ chainId: chain.id, controller, target: ownable, call: `setFee(${FEE})`, opId: id, digest, tx: hash, block: r.blockNumber.toString(), blockTime: Number(block.timestamp), eta: eta.toString(), explorer: tx(hash) }, null, 2) + "\n",
    );
}

main().catch((e) => {
  console.error(c.red(e instanceof Error ? e.message : String(e)));
  process.exit(1);
});
