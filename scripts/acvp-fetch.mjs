// Fetches the NIST ACVP sigVer test vectors for the two parameter sets Latch verifies on-chain and writes them as
// forge fixtures (contracts/test/fixtures/acvp-*.json), read by contracts/test/ACVP.t.sol.
//
//   node scripts/acvp-fetch.mjs            # pinned commit (reproducible)
//   node scripts/acvp-fetch.mjs --latest   # newest commit of the vector folders
//
// Source: github.com/usnistgov/ACVP-Server, gen-val/json-files/{ML-DSA-sigVer-FIPS204,SLH-DSA-sigVer-FIPS205}/
// internalProjection.json (prompt + expected result in one file).
//
// Only the groups that match how Latch signs are kept: external interface, pure mode (no pre-hash, no external mu),
// with a context string. The internal-interface, pre-hash and external-mu groups test other entry points of the
// algorithms, which Latch's verifiers do not expose.
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PINNED = "c719d09ba78c58c8a2083f0967c23fafb2e088bc";
const REPO = "usnistgov/ACVP-Server";
const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "contracts", "test", "fixtures");

const TARGETS = [
  { file: "acvp-mldsa44.json", dir: "ML-DSA-sigVer-FIPS204", parameterSet: "ML-DSA-44" },
  { file: "acvp-slhdsa128s.json", dir: "SLH-DSA-sigVer-FIPS205", parameterSet: "SLH-DSA-SHA2-128s" },
];

async function latestCommit(dir) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/commits?path=gen-val/json-files/${dir}&per_page=1`);
  if (!r.ok) throw new Error(`GitHub API: HTTP ${r.status}`);
  return (await r.json())[0].sha;
}

const hexOk = (s) => typeof s === "string" && /^[0-9a-fA-F]*$/.test(s);

async function main() {
  const latest = process.argv.includes("--latest");
  for (const t of TARGETS) {
    const commit = latest ? await latestCommit(t.dir) : PINNED;
    const url = `https://raw.githubusercontent.com/${REPO}/${commit}/gen-val/json-files/${t.dir}/internalProjection.json`;
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
    const vs = await r.json();
    const groups = vs.testGroups.filter(
      (g) => g.parameterSet === t.parameterSet && g.signatureInterface === "external" && g.preHash === "pure" && !g.externalMu,
    );
    if (groups.length === 0) throw new Error(`${t.dir}: no external/pure group for ${t.parameterSet}`);
    const cases = [];
    for (const g of groups) {
      for (const c of g.tests) {
        for (const k of ["pk", "message", "context", "signature"]) {
          if (!hexOk(c[k])) throw new Error(`${t.dir} tg ${g.tgId} tc ${c.tcId}: ${k} is not hex`);
        }
        cases.push({
          tgId: g.tgId,
          tcId: c.tcId,
          ok: c.testPassed === true,
          reason: String(c.reason ?? ""),
          pk: `0x${c.pk}`,
          msg: `0x${c.message}`,
          ctx: `0x${c.context}`,
          sig: `0x${c.signature}`,
        });
      }
    }
    const skipped = vs.testGroups
      .filter((g) => g.parameterSet === t.parameterSet && !groups.includes(g))
      .map((g) => ({ tgId: g.tgId, signatureInterface: g.signatureInterface, preHash: g.preHash, externalMu: !!g.externalMu, tests: g.tests.length }));
    const fixture = {
      source: { repo: `https://github.com/${REPO}`, commit, path: `gen-val/json-files/${t.dir}/internalProjection.json`, vsId: vs.vsId, revision: vs.revision },
      parameterSet: t.parameterSet,
      selection: "signatureInterface = external, preHash = pure (the way Latch signs: FIPS 204/205 pure mode with a context string)",
      skippedGroups: skipped,
      count: cases.length,
      valid: cases.filter((c) => c.ok).length,
      invalid: cases.filter((c) => !c.ok).length,
      cases,
    };
    writeFileSync(join(OUT, t.file), JSON.stringify(fixture, null, 1) + "\n");
    console.log(`${t.file}: ${cases.length} cases (${fixture.valid} valid, ${fixture.invalid} invalid) from ${commit.slice(0, 10)}`);
  }
  console.log("next: cd contracts && forge test --mc ACVP -vv");
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
