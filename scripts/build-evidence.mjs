#!/usr/bin/env node
// Runs the contract tests and writes src/data/evidence.json: suites, every test result, measured gas, contract sizes.
// Usage: node scripts/build-evidence.mjs   (needs Foundry on PATH or in ~/.foundry/bin)
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const contracts = join(root, "contracts");
const forgeBin = existsSync(join(homedir(), ".foundry", "bin", process.platform === "win32" ? "forge.exe" : "forge"))
  ? join(homedir(), ".foundry", "bin", process.platform === "win32" ? "forge.exe" : "forge")
  : "forge";
const forge = (args) => execFileSync(forgeBin, args, { cwd: contracts, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });

const extractJson = (s) => JSON.parse(s.slice(s.indexOf("{"), s.lastIndexOf("}") + 1));

console.log("forge test --json …");
const tests = extractJson(forge(["test", "--json"]));
const suites = [];
let gasLogs = [];
for (const [key, suite] of Object.entries(tests)) {
  const [file, name] = key.split(":");
  // skipped tests (the Safe fork test without LATCH_TESTNET_RPC) are left out rather than shown as failures
  const results = Object.entries(suite.test_results).filter(([, r]) => r.status !== "Skipped").map(([t, r]) => {
    const kind = r.kind ?? {};
    const gas = kind.Unit?.gas ?? kind.Fuzz?.mean_gas ?? undefined;
    if (name === "GasBench") gasLogs = gasLogs.concat(r.decoded_logs ?? []);
    return { name: t.replace(/\(.*\)$/, ""), ok: r.status === "Success", ...(gas ? { gas } : {}), ...(kind.Fuzz ? { fuzzRuns: kind.Fuzz.runs } : {}) };
  });
  if (results.length === 0) continue;
  suites.push({
    name,
    file: file.replace(/\\/g, "/"),
    passed: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    tests: results,
  });
}
suites.sort((a, b) => a.name.localeCompare(b.name));

const IDS = {
  "ML-DSA-44 verify (from pk)": ["mldsa44.verify", "ML-DSA-44 verify from the 1,312-byte public key"],
  "ML-DSA-44 verifyExpanded": ["mldsa44.verifyExpanded", "ML-DSA-44 verify from the stored expanded key (what accounts use)"],
  "ML-DSA-44 expandKey": ["mldsa44.expandKey", "ML-DSA-44 key expansion (once per key, at creation)"],
  "SLH-DSA-SHA2-128s verify": ["slh128s.verify", "SLH-DSA-SHA2-128s verify"],
  "LatchAccountFactory.create": ["account.create", "Create an account (stores key + expanded key)"],
  "LatchHybridFactory.create": ["hybrid.create", "Create a hybrid account"],
  "LatchControllerFactory.create": ["controller.create", "Create a controller"],
  "LatchAccount.execute (transfer + call)": ["account.execute", "Account execute (ETH transfer + one call)"],
  "LatchAccount.isValidSignature": ["account.erc1271", "Account ERC-1271 isValidSignature"],
  "LatchHybridAccount.execute (transfer)": ["hybrid.execute", "Hybrid execute (ETH transfer, both signatures)"],
  "LatchController.queue": ["controller.queue", "Controller queue (signed)"],
  "LatchController.cancel": ["controller.cancel", "Controller cancel (signed)"],
  "LatchController.execute (setValue)": ["controller.execute", "Controller execute after the delay"],
  "LatchControllerV2.breakGlassPause": ["controllerV2.breakGlassPause", "Controller v2 break-glass pause (cold key, no timelock)"],
  "Safe execTransaction with LatchSafeGuard": ["safeGuard.exec", "Safe transaction with the ML-DSA-44 co-signature guard (incl. a 1 ETH transfer)"],
};
// --json drops decoded logs, so read the gas bench's named values from its -vv text output.
gasLogs = forge(["test", "--mc", "GasBench|E2EV2", "-vv"]).split(String.fromCharCode(10));
const gas = [];
for (const line of gasLogs) {
  const m = /^(.*):\s+(\d+)$/.exec(line.trim());
  if (!m || !IDS[m[1]]) continue;
  const [id, operation] = IDS[m[1]];
  gas.push({ id, operation, gas: Number(m[2]), note: "execution gas, excludes the 21,000 base cost and calldata" });
}
gas.unshift({ id: "ecrecover", operation: "ECDSA ecrecover precompile (for comparison)", gas: 3000, note: "fixed precompile cost" });

console.log("forge build --sizes …");
const sizesRaw = extractJson(forge(["build", "--sizes", "--json"]));
const keep = ["MLDSA44Verifier", "SLHDSASha2128sVerifier", "LatchAccount", "LatchHybridAccount", "LatchController", "LatchAccountFactory", "LatchHybridFactory", "LatchControllerFactory", "LatchControllerV2", "LatchControllerV2Factory", "LatchSafeGuard", "LatchBatchVerifier"];
const sizes = keep.filter((c) => sizesRaw[c]).map((c) => ({ contract: c, runtimeBytes: sizesRaw[c].runtime_size, initBytes: sizesRaw[c].init_size }));

const toml = readFileSync(join(contracts, "foundry.toml"), "utf8");
const pick = (k) => (new RegExp(`^${k}\\s*=\\s*"?([^"\\n]+)"?`, "m").exec(toml) || [])[1];

const prev = existsSync(join(root, "src/data/evidence.json")) ? JSON.parse(readFileSync(join(root, "src/data/evidence.json"), "utf8")) : {};
const evidence = {
  updatedAt: new Date().toISOString(),
  releaseStage: prev.releaseStage ?? "testnet",
  audited: false,
  algorithm: {
    primary: "ML-DSA-44 (NIST FIPS 204), pure mode, context \"latch/v1\"",
    secondary: "SLH-DSA-SHA2-128s (NIST FIPS 205), pure mode, context \"latch/v1\" (hybrid accounts)",
    signingLibrary: "@noble/post-quantum 0.8.0",
    verifier: "Latch's own Solidity/Yul verifiers (contracts/src/verifiers), cross-checked against @noble/post-quantum signatures",
    nistCategory: "ML-DSA-44: category 2; SLH-DSA-SHA2-128s: category 1",
  },
  compiler: { solc: pick("solc_version"), evmVersion: pick("evm_version"), optimizer: pick("optimizer") === "true", optimizerRuns: Number(pick("optimizer_runs")) },
  gas,
  deployGas: prev.deployGas ?? [],
  suites,
  sizes,
  limitations: [
    "Not independently audited. Treat as testnet software.",
    "Verifiers are tested against @noble/post-quantum signatures, tampered variants, and the NIST ACVP sigVer vectors for the way Latch signs (ML-DSA-44 and SLH-DSA-SHA2-128s, external interface, pure mode: 15 + 14 cases, all matching NIST's expected result). The ACVP groups for the internal interface, pre-hash and external mu do not apply to Latch and are not run. Passing test vectors is not a CAVP or CMVP validation.",
    "LatchControllerV2, LatchSafeGuard and LatchBatchVerifier were deployed on 2026-12-13, after the v1 contracts, and are tested in Foundry (the Safe guard also against the real Safe v1.4.1 on a Robinhood Chain testnet fork); their end-to-end run with real signatures was on testnet. A Safe guard can freeze a Safe if its ML-DSA key is lost.",
    "Post-quantum verification costs millions of gas (see the table); creating an account costs about 11M gas once because it stores the expanded key.",
    "The daily limit counts native ETH only; ERC-20 transfers are not limited.",
    "Rotating a controller key does not cancel operations already queued; cancel them explicitly.",
    "An opId can never be queued twice; use a new salt for a repeat change.",
    "The relaying wallet is an ordinary ECDSA wallet. It cannot authorise anything, but it can refuse to relay (censorship); any other wallet can relay instead.",
    "Robinhood Chain itself, its sequencer and its bridge still rely on classical cryptography. Latch protects contract authority, not the chain.",
  ],
};
writeFileSync(join(root, "src/data/evidence.json"), JSON.stringify(evidence, null, 2) + "\n");
const total = suites.reduce((n, s) => n + s.passed + s.failed, 0);
const failed = suites.reduce((n, s) => n + s.failed, 0);
console.log(`wrote src/data/evidence.json: ${suites.length} suites, ${total} tests, ${failed} failed, ${gas.length} gas rows, ${sizes.length} sizes`);
if (failed) process.exit(1);
