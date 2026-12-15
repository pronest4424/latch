# Developer handoff: how to reproduce everything

Every number Latch publishes comes from one of the commands below. Run them from the repository root unless a
`cd` says otherwise. Not audited: see `docs/audit/`.

## Tools

| Tool | Version used | Notes |
|---|---|---|
| Node.js | 22+ (24 used) | `npm install` |
| Foundry (`forge`, `cast`) | 1.x | contracts; `contracts/foundry.toml` pins solc 0.8.28, `evm_version = paris` |
| Python | 3.10+ | only for Slither |
| Slither | 0.11.6 | `python -m venv .venv-slither && .venv-slither/Scripts/pip install slither-analyzer` (Windows path; `bin/` on Linux/macOS) |
| Aderyn | 0.6.x | `cargo install --git https://github.com/Cyfrin/aderyn aderyn --locked` (or Cyfrin's installer) |
| Rust | 1.80+ | native benchmark and research crate |

## Contracts: build and test

```bash
cd contracts
forge build
forge test                                   # unit, fuzz, end-to-end with real signatures, ACVP, invariants
LATCH_TESTNET_RPC=https://rpc.testnet.chain.robinhood.com forge test   # also runs the Safe v1.4.1 fork test
FOUNDRY_PROFILE=ci forge test                # 256 fuzz runs, deeper invariant runs
```

Last full run (2026-12-14): **145 tests, 0 failed** (20 suites, with the fork test), including 6 invariant suites
holding 21 properties.

### Invariant tests only

```bash
cd contracts
forge test --match-path "test/invariants/*"                 # 64 runs x depth 32 per suite (foundry.toml [invariant])
FOUNDRY_PROFILE=ci forge test --match-path "test/invariants/*"   # 256 runs x depth 64 = 16,384 calls per suite
```

`fail_on_revert = true`: every handler catches the attacker's expected failures itself, so any other revert (for
example an owner-signed operation that should have worked) fails the run. Last deep run (2026-12-14, ci profile):
6 suites x 16,384 calls = 98,304 calls, 0 reverts, 21/21 properties held.

| File | Property |
|---|---|
| `Relayer.invariant.t.sol` | A relayer can never make an account act without a fresh owner signature (forged, replayed, tampered, direct self-calls, ERC-1271). |
| `Nonce.invariant.t.sol` | No replay across accounts, controllers or chain ids sharing one key; nonces only go up. |
| `BreakGlass.invariant.t.sol` | The cold key can only call `pause()`: no funds, no unpause, no owner or upgrade change, no queue/execute, no controller change. |
| `SafeGuard.invariant.t.sol` | No Safe transaction runs without a fresh co-signature for that transaction, nonce and executor. |
| `DailyLimit.invariant.t.sol` | ETH spent per UTC day while a limit is set stays within it; a raise never applies before 1 day. Plus `test_limitIsPerUtcDay_notRolling` documenting the window. |
| `HybridBothVerify.invariant.t.sol` | A hybrid account needs both ML-DSA and SLH-DSA over the same digest. |

The invariant suites use mock verifiers: they test the contracts' logic. The cryptography is tested with real
signatures in `E2E.t.sol`, `E2EV2.t.sol`, the verifier suites and `ACVP.t.sol`.

## NIST ACVP vectors

```bash
node scripts/acvp-fetch.mjs                 # fixtures from usnistgov/ACVP-Server at the pinned commit (already in the repo)
node scripts/acvp-report.mjs                # runs ACVPTest, writes src/data/acvp-report.json, prints the totals
```

Result: FIPS 204 ML-DSA-44 15/15, FIPS 205 SLH-DSA-SHA2-128s 14/14, 0 failed. These are the groups for the way Latch
signs (external interface, pure, with context). The rest of the ACVP sigVer set (pre-hash, internal interface,
external mu) does not apply and is not run. Test vectors, not a CAVP/CMVP validation.

## Gas

```bash
node scripts/build-evidence.mjs             # forge gas table + sizes -> src/data/evidence.json (shown on /console/evidence)
node scripts/batch-gas.mjs --network mainnet   # LatchBatchVerifier vs separate calls, eth_estimateGas, read-only
bash scripts/demo-proof.sh mainnet          # the test summary, ACVP totals and batch gas in one go
```

## Static analysis

```bash
cd contracts
slither . --filter-paths "test/|script/|lib/" --exclude-dependencies
aderyn . --src src
```

Findings and the reason for every one we keep: `docs/audit/static-analysis-report.md`.

## Source lines (audit scope)

```bash
node scripts/sloc.mjs contracts/src/*.sol contracts/src/verifiers/*.sol contracts/src/utils/*.sol contracts/src/interfaces/*.sol
```

## Research: ZK verification of ML-DSA (not for mainnet)

See `research/zk-mldsa-groth16/README.md` and `BENCHMARK.md` for what was measured, what was not, and the commands.

SP1 does not run on Windows, so proving runs on GitHub's Linux runners:

```bash
gh workflow run zk-mldsa-proof.yml -f stage=execute    # cycle counts and the program vkey (~5 min)
gh workflow run zk-mldsa-proof.yml -f stage=groth16    # + Groth16 proof and the Foundry fixture (~30 min)
gh run download <run id>                                # logs and latch-mldsa44-groth16-fixture.json
cd research/zk-mldsa-groth16/contracts && forge test -vv --mt test_gas_realLatchMldsaProof_ifPresent
node research/zk-mldsa-groth16/onchain-gas.mjs 0x8b8B0492d2bbf532ffB1E44D972EeAB860db2411   # testnet, read-only
```

Last run (2026-12-14): 277,176 transaction gas on Robinhood Chain testnet for the ZK path, against 2,753,095 for the
Solidity `verifyExpanded` on the same signature.

## ZK account (`LatchZKAccount`, testnet)

The guest program uses SP1's Keccak precompile through a patched sha3 (`research/zk-mldsa-groth16/vendor`), so its
vkey differs from the research run above. Prove any (pk, digest, sig) with the workflow's `input`:

```bash
gh workflow run zk-mldsa-proof.yml --ref <branch> -f stage=execute -f prover=cpu        # instructions + vkey
SP1_VERIFIER=0x.. ZK_PROGRAM_VKEY=0x.. forge script script/DeployZK.s.sol --rpc-url <rpc> --broadcast ...   # (in contracts/)
npx tsx scripts/e2e-zk.ts keys                                                          # throwaway key in .keys/
forge script script/E2EZK.s.sol --sig "setup()" --rpc-url <rpc> --keystore <ks> --password-file <pw> --sender <addr> --broadcast
npx tsx scripts/e2e-zk.ts sign                                                          # writes research/zk-mldsa-groth16/inputs/zk-account-<id>.json
gh workflow run zk-mldsa-proof.yml --ref <branch> -f stage=groth16 -f prover=cpu -f input=inputs/zk-account-46630.json
gh run download <run id>                                                                 # proofs/inputs/zk-account-46630.json
npx tsx scripts/e2e-zk.ts proof <downloaded proof json>                                 # eth_call check, then into the ops file
forge script script/E2EZK.s.sol --sig "act()" ... --broadcast                           # executeWithProof, then execute
npx tsx scripts/e2e-zk.ts record                                                        # contracts/deployments/e2e-zk-<id>.json
LATCH_TESTNET_RPC=https://rpc.testnet.chain.robinhood.com forge test --mc ZKProofFork -vv  # real proofs, fork
```

Proofs from the console (`/api/zk-proofs`, `src/lib/server/zk-proofs.ts`) start `.github/workflows/zk-account-proof.yml`
with a job id; the workflow fetches the job from the site and posts the proof back, and the server keeps it only after an
on-chain `verifyProof`. Railway env: `ZK_PROVER_GITHUB_TOKEN` (fine-grained token for the repo, "Actions: read and
write" only; without it the console button is greyed out), optional `ZK_PROVER_REPO` (default pronest4424/latch),
`ZK_PROVER_REF` (main), `ZK_PROVER_MAX_PENDING` (3), `ZK_PROVER_DAILY_LIMIT` (10). Optional repo variable
`LATCH_SITE_URL` (default https://www.latchlabs.tech).

`-f prover=network` proves on the Succinct Prover Network instead (repo secret `SP1_NETWORK_PRIVATE_KEY`, a requester
key funded with PROVE on Ethereum mainnet).

## Deploy, verify, sync

```bash
cd contracts
forge script script/Deploy.s.sol   --rpc-url <rpc> --account <keystore> --broadcast    # verifiers + v1 factories
forge script script/DeployV2.s.sol --rpc-url <rpc> --account <keystore> --broadcast    # batch verifier + v2 factory
forge verify-contract <address> <path>:<Name> --chain <4663|46630> --verifier sourcify --constructor-args <hex>
cd .. && node scripts/sync-deployments.mjs <mainnet|testnet> && node scripts/sync-abis.mjs
```

Mainnet transactions are always sent by the project owner's own key.

## Testnet demos (recorded proofs)

```bash
npx tsx scripts/demo/setup.ts wallet        # throwaway demo wallet in .keys/ (git-ignored); fund it with test ETH
npx tsx scripts/demo/setup.ts ownable       # an ECDSA-owned demo contract
npx tsx scripts/demo/setup.ts safe          # Safe v1.4.1 + LatchSafeGuard
npx tsx scripts/demo/safe-guard.ts          # refused without a co-signature, executed with one
npx tsx scripts/demo/queue.ts               # a signed queue() on the testnet LatchControllerV2
```

## Documents

| | |
|---|---|
| Audit scope | `docs/audit/AUDIT-SCOPE.md` |
| Threat model | `docs/audit/THREAT-MODEL.md` |
| Static analysis | `docs/audit/static-analysis-report.md` |
| ML-DSA-44 precompile draft | `docs/eips/eip-mldsa44-precompile.md` |
| Protocol spec | `docs/spec.md` |
