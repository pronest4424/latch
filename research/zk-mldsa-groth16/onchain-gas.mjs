// Robinhood Chain testnet, read-only: verify the real Latch ML-DSA-44 Groth16 proof through the deployed
// LatchGroth16Verifier, and compare transaction gas (eth_estimateGas: 21k base + calldata + execution) with
// Latch's Solidity verifier on the same signature. Nothing is sent.
//   node research/zk-mldsa-groth16/onchain-gas.mjs <LatchGroth16Verifier address>
import { readFileSync } from "node:fs";
import { createPublicClient, encodeFunctionData, http, parseAbi, stringToHex } from "viem";

const wrapper = process.argv[2];
const fx = JSON.parse(readFileSync("research/zk-mldsa-groth16/contracts/test/fixtures/latch-mldsa44-groth16-fixture.json", "utf8"));
const src = JSON.parse(readFileSync("contracts/test/fixtures/mldsa44.json", "utf8")).cases[0];
const dep = JSON.parse(readFileSync("src/contracts/deployments.json", "utf8")).testnet.contracts;
const c = createPublicClient({ transport: http("https://rpc.testnet.chain.robinhood.com", { timeout: 60_000, retryCount: 3 }) });
const abi = parseAbi([
  "function verify(bytes pk, bytes message, bytes ctx, bytes sig) view returns (bool)",
  "function verifyExpanded(bytes ek, bytes message, bytes ctx, bytes sig) view returns (bool)",
  "function expandKey(bytes pk) view returns (bytes)",
]);
const ctx = stringToHex("latch/v1");
if (fx.pk.toLowerCase() !== src.pk.toLowerCase() || fx.digest.toLowerCase() !== src.msg.toLowerCase()) throw new Error("fixture is not case 0");

const run = async (label, to, fn, args) => {
  const data = encodeFunctionData({ abi, functionName: fn, args });
  const [r, gas] = await Promise.all([c.call({ to, data }), c.estimateGas({ to, data })]);
  const ok = BigInt(r.data ?? "0x0") === BigInt(1);
  console.log(`${label.padEnd(52)} result=${ok}  tx gas=${gas.toLocaleString("en-US")}  calldata=${(data.length - 2) / 2} bytes`);
  return { ok, gas };
};
const head = await c.getBlockNumber();
console.log(`Robinhood Chain testnet, block ~${head}. Same signature: contracts/test/fixtures/mldsa44.json cases[0].`);
const zk = await run("LatchGroth16Verifier.verify (ZK proof)", wrapper, "verify", [fx.pk, fx.digest, ctx, fx.proof]);
const bad = await run("  same proof, digest + 1 (must be false)", wrapper, "verify", [fx.pk, `0x${(BigInt(fx.digest) ^ 1n).toString(16).padStart(64, "0")}`, ctx, fx.proof]);
const ek = await c.readContract({ address: dep.MLDSA44Verifier.address, abi, functionName: "expandKey", args: [src.pk] });
const ex = await run("MLDSA44Verifier.verifyExpanded (Solidity, accounts)", dep.MLDSA44Verifier.address, "verifyExpanded", [ek, src.msg, ctx, src.sig]);
const raw = await run("MLDSA44Verifier.verify (Solidity, bare key)", dep.MLDSA44Verifier.address, "verify", [src.pk, src.msg, ctx, src.sig]);
if (!zk.ok || bad.ok || !ex.ok || !raw.ok) throw new Error("unexpected verification result");
console.log(`ZK path vs verifyExpanded: ${(Number(ex.gas) / Number(zk.gas)).toFixed(1)}x less gas; vs bare key: ${(Number(raw.gas) / Number(zk.gas)).toFixed(1)}x less`);
