// Testnet setup for the recorded demos. Run once, in this order:
//
//   npx tsx scripts/demo/setup.ts wallet    make the throwaway demo wallet (.keys/, git-ignored); prints its address
//   (fund that address with a little testnet ETH, e.g. 0.003)
//   npx tsx scripts/demo/setup.ts ownable   deploy DemoOwnable owned by the demo wallet (an ECDSA-run "protocol")
//   npx tsx scripts/demo/setup.ts safe      Safe v1.4.1 owned by the demo wallet + its LatchSafeGuard (setGuard)
//
// Addresses are written to contracts/deployments/demo-<chainid>.json. Testnet only.
import { encodeAbiParameters, encodeFunctionData, formatEther, getAddress, keccak256, parseAbi, parseEther, toHex, zeroAddress, type Address } from "viem";
import { artifact, c, chain, demoKeys, demoWallet, deployment, guardKey, ownerSig, pc, readState, row, safeAbi, short, tx, writeState } from "./common";

const SAFE_SINGLETON: Address = "0x41675C099F32341bf84BFc5382aF534df5C7461a"; // Safe v1.4.1
const SAFE_PROXY_FACTORY: Address = "0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67";
const SAFE_FUNDING = parseEther("0.0002");

const factoryAbi = parseAbi([
  "function createProxyWithNonce(address singleton, bytes initializer, uint256 saltNonce) returns (address)",
  "event ProxyCreation(address indexed proxy, address singleton)",
]);


async function send(label: string, p: Parameters<ReturnType<typeof demoWallet>["wc"]["sendTransaction"]>[0]) {
  const { wc } = demoWallet();
  const hash = await wc.sendTransaction(p);
  const r = await pc.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`${label}: ${hash} reverted`);
  row(label, `${c.green("ok")} ${short(hash, 6)} block ${r.blockNumber} ${c.dim(tx(hash))}`);
  return r;
}

async function main() {
  const cmd = process.argv[2];
  if (cmd === "wallet") {
    demoKeys(true);
    const { account } = demoWallet();
    const bal = await pc.getBalance({ address: account.address });
    row("demo wallet", account.address);
    row("balance", `${formatEther(bal)} ETH on ${chain.name}`);
    return;
  }

  const { account } = demoWallet();
  if (cmd === "ownable") {
    const { abi, bytecode } = artifact("DemoOwnable");
    const { wc } = demoWallet();
    const hash = await wc.deployContract({ abi, bytecode, args: [] });
    const r = await pc.waitForTransactionReceipt({ hash });
    if (r.status !== "success" || !r.contractAddress) throw new Error(`deploy ${hash} failed`);
    writeState({ wallet: account.address, ownable: getAddress(r.contractAddress), ownableTx: hash });
    row("DemoOwnable", `${r.contractAddress} owner ${short(account.address)} ${c.dim(tx(hash))}`);
    return;
  }

  if (cmd === "safe") {
    if (readState().safe) throw new Error(`A demo Safe exists already: ${readState().safe}`);
    const init = encodeFunctionData({ abi: safeAbi, functionName: "setup", args: [[account.address], BigInt(1), zeroAddress, "0x", zeroAddress, zeroAddress, BigInt(0), zeroAddress] });
    const salt = BigInt(keccak256(encodeAbiParameters([{ type: "string" }, { type: "uint256" }, { type: "address" }], ["latch-demo", BigInt(chain.id), account.address])));
    const { result: predicted } = await pc.simulateContract({ account, address: SAFE_PROXY_FACTORY, abi: factoryAbi, functionName: "createProxyWithNonce", args: [SAFE_SINGLETON, init, salt] });
    await send("create Safe", { to: SAFE_PROXY_FACTORY, data: encodeFunctionData({ abi: factoryAbi, functionName: "createProxyWithNonce", args: [SAFE_SINGLETON, init, salt] }) });
    const safe = predicted as Address;
    await send("fund Safe", { to: safe, value: SAFE_FUNDING });

    const g = artifact("LatchSafeGuard");
    const { wc } = demoWallet();
    const gk = guardKey();
    const gh = await wc.deployContract({ abi: g.abi, bytecode: g.bytecode, args: [deployment("MLDSA44Verifier"), safe, toHex(gk.publicKey)] });
    const gr = await pc.waitForTransactionReceipt({ hash: gh });
    if (gr.status !== "success" || !gr.contractAddress) throw new Error(`guard deploy ${gh} failed`);
    const guard = getAddress(gr.contractAddress);
    row("guard", `${guard} ${c.dim(tx(gh))}`);

    // Safe nonce 0: install the guard (no guard yet, so the owner's signature is enough).
    const setGuard = encodeFunctionData({ abi: parseAbi(["function setGuard(address)"]), functionName: "setGuard", args: [guard] });
    await send("setGuard", {
      to: safe,
      data: encodeFunctionData({ abi: safeAbi, functionName: "execTransaction", args: [safe, BigInt(0), setGuard, 0, BigInt(0), BigInt(0), BigInt(0), zeroAddress, zeroAddress, ownerSig(account.address)] }),
    });
    const slot = await pc.getStorageAt({ address: safe, slot: keccak256(toHex("guard_manager.guard.address")) });
    if (!slot || BigInt(slot) !== BigInt(guard)) throw new Error("the Safe's guard slot does not hold the guard");
    writeState({ wallet: account.address, safe, guard, guardTx: gh });
    row("Safe", `${safe} owner ${short(account.address)}, threshold 1, guard ${short(guard)}`);
    return;
  }
  throw new Error("usage: setup.ts wallet|ownable|safe");
}

main().catch((e) => {
  console.error(c.red(e instanceof Error ? e.message : String(e)));
  process.exit(1);
});
