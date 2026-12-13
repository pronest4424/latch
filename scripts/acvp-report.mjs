#!/usr/bin/env node
// Runs the NIST ACVP sigVer suite (contracts/test/ACVP.t.sol) and writes src/data/acvp-report.json: per standard,
// how many official vectors ran, what NIST expects for each, and what the on-chain verifier answered.
// Only the ACVP groups for the way Latch signs run (external interface, pure mode, with a context string); the
// other groups are listed as skipped. Passing these vectors is a correctness check, not a CAVP/CMVP validation.
//
//   node scripts/acvp-report.mjs           run forge, write the report, print the summary
//   node scripts/acvp-report.mjs --print   print the summary of the existing report
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const out = join(root, "src", "data", "acvp-report.json");
const fixtures = join(root, "contracts", "test", "fixtures");

const SUITES = [
  { test: "test_acvp_mldsa44_sigVer()", fixture: "acvp-mldsa44.json", standard: "FIPS 204", algorithm: "ML-DSA", prefix: "ML-DSA-44 tcId " },
  { test: "test_acvp_slhdsa128s_sigVer()", fixture: "acvp-slhdsa128s.json", standard: "FIPS 205", algorithm: "SLH-DSA", prefix: "SLH-DSA-SHA2-128s tcId " },
];

function run() {
  const raw = execFileSync("forge", ["test", "--mc", "ACVPTest", "--json", "-vv"], { cwd: join(root, "contracts"), encoding: "utf8", maxBuffer: 64 << 20 });
  const results = JSON.parse(raw.slice(raw.indexOf("{")))["test/ACVP.t.sol:ACVPTest"].test_results;
  const forgeVersion = execFileSync("forge", ["--version"], { encoding: "utf8" }).split("\n")[0].trim();
  const suites = SUITES.map((s) => {
    const fx = JSON.parse(readFileSync(join(fixtures, s.fixture), "utf8"));
    const r = results[s.test];
    if (!r) throw new Error(`forge did not run ${s.test}`);
    const answered = new Map();
    for (const line of r.decoded_logs) {
      if (!line.startsWith(s.prefix)) continue;
      const [id, got] = line.slice(s.prefix.length).split(": ");
      answered.set(Number(id), got);
    }
    const cases = fx.cases.map((c) => {
      const got = answered.get(c.tcId) ?? null;
      const expected = c.ok ? "accept" : "reject";
      return { tgId: c.tgId, tcId: c.tcId, nist: c.reason, expected, onchain: got, match: got === expected };
    });
    const passed = cases.filter((c) => c.match).length;
    return {
      standard: s.standard,
      algorithm: s.algorithm,
      parameterSet: fx.parameterSet,
      selection: fx.selection,
      testGroups: [...new Set(cases.map((c) => c.tgId))],
      vectors: cases.length,
      expectedAccept: cases.filter((c) => c.expected === "accept").length,
      expectedReject: cases.filter((c) => c.expected === "reject").length,
      passed,
      failed: cases.length - passed,
      forgeStatus: r.status,
      skippedGroups: fx.skippedGroups,
      source: fx.source,
      cases,
    };
  });
  const report = {
    generatedAt: new Date().toISOString(),
    tool: forgeVersion,
    suite: "contracts/test/ACVP.t.sol",
    note: "NIST ACVP sigVer vectors for the interface Latch uses (external, pure, with context). A correctness check, not a CAVP/CMVP validation.",
    totals: { vectors: suites.reduce((a, s) => a + s.vectors, 0), passed: suites.reduce((a, s) => a + s.passed, 0), failed: suites.reduce((a, s) => a + s.failed, 0) },
    suites,
  };
  writeFileSync(out, JSON.stringify(report, null, 2) + "\n");
  return report;
}

function print(r) {
  const pad = (s, n) => String(s).padEnd(n);
  const lpad = (s, n) => String(s).padStart(n);
  console.log("NIST ACVP sigVer vectors against Latch's on-chain verifiers");
  console.log(`source  usnistgov/ACVP-Server @ ${r.suites[0].source.commit.slice(0, 12)}   run ${r.generatedAt.slice(0, 19).replace("T", " ")} UTC`);
  console.log("");
  console.log(`${pad("standard", 10)}${pad("parameter set", 20)}${lpad("vectors", 8)}${lpad("accept", 8)}${lpad("reject", 8)}${lpad("passed", 8)}${lpad("failed", 8)}`);
  for (const s of r.suites)
    console.log(`${pad(s.standard, 10)}${pad(s.parameterSet, 20)}${lpad(s.vectors, 8)}${lpad(s.expectedAccept, 8)}${lpad(s.expectedReject, 8)}${lpad(s.passed, 8)}${lpad(s.failed, 8)}`);
  console.log(`${pad("total", 30)}${lpad(r.totals.vectors, 8)}${lpad("", 16)}${lpad(r.totals.passed, 8)}${lpad(r.totals.failed, 8)}`);
  console.log("");
  console.log("Groups: ML-DSA-44 tgId " + r.suites[0].testGroups.join(",") + ", SLH-DSA-SHA2-128s tgId " + r.suites[1].testGroups.join(",") + " (external interface, pure, with context).");
  console.log("Not run (Latch does not sign that way): pre-hash, internal interface, external mu.");
  console.log("A correctness check against NIST's vectors, not a CAVP/CMVP validation.");
}

const report = process.argv.includes("--print") ? JSON.parse(readFileSync(out, "utf8")) : run();
print(report);
if (report.totals.failed > 0) process.exit(1);
