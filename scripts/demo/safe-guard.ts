// Recorded demo: a Safe v1.4.1 with LatchSafeGuard, on testnet.
//   A. the owner sends a transfer with the owner signature only: the guard refuses it, on-chain (status 0)
//   B. the same transfer with an ML-DSA-44 co-signature appended: it executes
//
//   npx tsx scripts/demo/safe-guard.ts [--pace 700] [--json out.json]
// Needs scripts/demo/setup.ts wallet + safe first. Every digest is checked against the chain before signing.
import { writeFileSync } from "node:fs";
import { BaseError, concat, decodeErrorResult, decodeEventLog, encodeFunctionData, formatEther, parseAbi, parseEther, zeroAddress, type Address, type Hex } from "viem";
import { fingerprint, safeGuardDigest, safeGuardSuffix, safeTxHash } from "../../src/lib/latch/digest";
import { signDigest, verifyDigest } from "../../src/lib/latch/pq";
import { artifact, c, chain, demoWallet, guardKey, ownerSig, pc, readState, row, safeAbi, short, sleep, tx } from "./common";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const PACE = Number(arg("--pace") ?? 0);
const TRANSFER = parseEther("0.00001");
const RECIPIENT: Address = "0xB41635EA928C1E1CEcA4541a6452C716c02DE5fa"; // the testnet deployer
const guardAbi = [...artifact("LatchSafeGuard").abi, ...parseAbi(["function digestFor(bytes32,address,uint256) view returns (bytes32)"])];
const beat = () => sleep(PACE);

async function main() {
  const st = readState();
  const safe = st.safe as Address;
  const guard = st.guard as Address;
  if (!safe || !guard) throw new Error('Run "npx tsx scripts/demo/setup.ts safe" first.');
  const { account, wc } = demoWallet();
  const nonce = await pc.readContract({ address: safe, abi: safeAbi, functionName: "nonce" });
  const exec = (signatures: Hex) =>
    encodeFunctionData({ abi: safeAbi, functionName: "execTransaction", args: [RECIPIENT, TRANSFER, "0x", 0, BigInt(0), BigInt(0), BigInt(0), zeroAddress, zeroAddress, signatures] });
  const out: Record<string, unknown> = { chainId: chain.id, safe, guard, owner: account.address, recipient: RECIPIENT, value: formatEther(TRANSFER), safeNonce: nonce.toString() };

  console.log(c.bold(`LatchSafeGuard on ${chain.name} (${chain.id})`));
  row("Safe", `${safe}  ${c.dim("Safe v1.4.1 · 1 owner · threshold 1")}`);
  row("guard", `${guard}  ${c.dim("ML-DSA-44 co-signer")}`);
  row("transfer", `${formatEther(TRANSFER)} ETH → ${short(RECIPIENT)}  ${c.dim(`Safe nonce ${nonce}`)}`);
  await beat();

  // ---- A: owner signature only
  console.log("");
  console.log(c.bold(c.amber("A  Owner signature only, no ML-DSA-44 co-signature")));
  const dataA = exec(ownerSig(account.address));
  let reason = "reverted";
  try {
    await pc.call({ account, to: safe, data: dataA });
    reason = "(simulation passed?)";
  } catch (e) {
    const data = ((e as BaseError).walk((x) => typeof (x as { data?: unknown }).data === "string") as { data?: Hex } | null)?.data;
    try {
      if (data) reason = `${decodeErrorResult({ abi: guardAbi, data }).errorName}()`;
    } catch {}
  }
  row("simulate", `${c.red("reverts")}: ${c.bold(reason)} ${c.dim("from LatchSafeGuard")}`);
  await beat();
  row("send", c.dim("sending it anyway, so the refusal is on-chain…"));
  const hashA = await wc.sendTransaction({ to: safe, data: dataA, gas: BigInt(400_000) });
  const rA = await pc.waitForTransactionReceipt({ hash: hashA });
  const nonceAfterA = await pc.readContract({ address: safe, abi: safeAbi, functionName: "nonce" });
  row("tx", hashA);
  row("result", rA.status === "reverted" ? `${c.red(c.bold("✗ REVERTED"))} block ${rA.blockNumber} · Safe nonce still ${nonceAfterA} · nothing moved` : c.amber(`unexpected: ${rA.status}`));
  out.a = { tx: hashA, status: rA.status, block: rA.blockNumber.toString(), reason, explorer: tx(hashA) };
  await beat();

  // ---- B: with the ML-DSA-44 co-signature
  console.log("");
  console.log(c.bold(c.cyan("B  Owner signature + ML-DSA-44 co-signature")));
  const hash = safeTxHash({ chainId: chain.id, safe, tx: { to: RECIPIENT, value: TRANSFER, data: "0x", nonce } });
  const digest = safeGuardDigest({ chainId: chain.id, guard, safe, safeNonce: nonce, safeTxHash: hash, executor: account.address });
  const onchain = await pc.readContract({ address: guard, abi: guardAbi, functionName: "digestFor", args: [hash, account.address, nonce] });
  if (onchain !== digest) throw new Error("digest differs from LatchSafeGuard.digestFor");
  row("digest", `${short(digest, 8)}  ${c.green("= guard.digestFor() on-chain")}`);
  row("words", fingerprint(digest));
  const k = guardKey();
  const sig = signDigest("ml-dsa-44", digest, k.secretKey);
  if (!verifyDigest("ml-dsa-44", digest, sig, k.publicKey)) throw new Error("local verify failed");
  row("sign", `ML-DSA-44 · ${(sig.length - 2) / 2}-byte signature, appended after the owner signature`);
  await beat();
  const hashB = await wc.sendTransaction({ to: safe, data: exec(concat([ownerSig(account.address), safeGuardSuffix(sig)])) });
  const rB = await pc.waitForTransactionReceipt({ hash: hashB });
  const consumed = rB.logs.some((l) => {
    try {
      return l.address.toLowerCase() === guard.toLowerCase() && decodeEventLog({ abi: guardAbi, data: l.data, topics: l.topics }).eventName === "GuardConsumed";
    } catch {
      return false;
    }
  });
  const nonceAfterB = await pc.readContract({ address: safe, abi: safeAbi, functionName: "nonce" });
  row("tx", hashB);
  row(
    "result",
    rB.status === "success"
      ? `${c.green(c.bold("✓ EXECUTED"))} block ${rB.blockNumber} · ${consumed ? "GuardConsumed · " : ""}Safe nonce ${nonceAfterB} · ${formatEther(TRANSFER)} ETH sent`
      : c.red(`unexpected: ${rB.status}`),
  );
  row("gas", `${rB.gasUsed.toLocaleString("en-US")} (ML-DSA-44 check on-chain)`);
  row("explorer", tx(hashB));
  out.b = { tx: hashB, status: rB.status, block: rB.blockNumber.toString(), gasUsed: rB.gasUsed.toString(), guardConsumed: consumed, digest, explorer: tx(hashB), sigBytes: (sig.length - 2) / 2 };
  out.revertTxExplorer = tx(hashA);
  const json = arg("--json");
  if (json) writeFileSync(json, JSON.stringify(out, null, 2) + "\n");
}

main().catch((e) => {
  console.error(c.red(e instanceof Error ? e.message : String(e)));
  process.exit(1);
});
