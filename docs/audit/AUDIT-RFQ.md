# Request for audit quote: Latch ZK account (and optionally the Latch core contracts)

**Repository:** https://github.com/pronest4424/latch (public, MIT)
**Site:** https://www.latchlabs.tech
**Status:** nothing in Latch has had an external audit. An internal review of the ZK account was done before its
mainnet deployment: [`INTERNAL-REVIEW-ZK.md`](INTERNAL-REVIEW-ZK.md). It is not a substitute for this audit.

## What Latch is

Latch moves control of smart contracts and treasuries on Robinhood Chain (an Arbitrum Orbit L2, chain id 4663) from
ECDSA keys to post-quantum signatures checked on-chain: ML-DSA-44 (FIPS 204) and SLH-DSA-SHA2-128s (FIPS 205), verified
in Solidity. Products: smart accounts, a hybrid account (both schemes), a timelocked admin controller with a break-glass
pause, and a Safe guard. Since 2026-12-15 there is also a **ZK account**: the same account can be authorised by an
SP1 Groth16 proof that its ML-DSA-44 signature verified, for about 8.5x less gas (301,654 vs 2,572,673 gas on mainnet).

## What we ask you to quote

| Lot | Scope | Size | Priority |
|---|---|---|---|
| **A. ZK account** | The four Solidity files and the SP1 guest code in the [ZK addendum](AUDIT-SCOPE.md#addendum-zk-account-added-2026-12-15-frozen-at-b83f894), frozen at commit `b83f894f8fb49eee0195b5a7177389a9899d68ee` | 187 Solidity SLOC; guest 100 Rust SLOC (`lib/src/lib.rs`, `program/src/main.rs`) plus a 66-line patch of the `sha3` crate | **Required** |
| B. Core contracts | The frozen scope in [AUDIT-SCOPE.md](AUDIT-SCOPE.md) (verifiers, accounts, controllers, Safe guard, factories), frozen at `524d6770e043db3d0ff36e4b0570418f35d73594` | 1,953 Solidity SLOC, of which the ML-DSA-44 verifier is 783 (mostly Yul) and the SLH-DSA verifier 145 | Optional, quote separately |

Lot A depends on two contracts from lot B (`LatchAccountBase`, `LatchMLDSAKey`) and on `MLDSA44Verifier` for its
signature path. Read them as context; findings in them are welcome under either lot.

### Lot A in one paragraph

`LatchZKAccount` adds `executeWithProof(calls, deadline, proof)` to the account. It signs the same digest as `execute`
and shares its nonce. `LatchMLDSAProofVerifier` rebuilds the 96-byte public values `abi.encode(keccak256(pk), digest, true)`
and calls Succinct's `SP1VerifierGroth16` v6.1.0 (pinned by its `VERIFIER_HASH`, with a 500k gas cap), accepting only
exactly 356-byte proofs. The SP1 guest verifies FIPS 204 ML-DSA-44 with context `latch/v1` using the `fips204` 0.5.1
crate and commits those public values. Keccak runs through SP1's precompile via a vendored, patched `sha3` 0.10.9. The
guest is built reproducibly (Docker `sp1:v6.10.0`, `--locked`); its vkey is committed in
`research/zk-mldsa-groth16/program/vkey.txt` and checked by CI. A proof switch can be turned on and off by the owner
and only off by the guardian.

## Questions we most want answered

From the scope document, in short:

1. Can `executeWithProof` run an operation the key holder did not sign (another digest, account, chain, nonce, a rotated
   or recovering key)?
2. Can the ERC-1271 length dispatch (2,420 bytes = signature, anything else = proof) be abused?
3. Can any gas amount, return data or verifier behaviour turn a bad proof into acceptance in `LatchMLDSAProofVerifier`?
4. Does the guest commit `valid = true` only when FIPS 204 verification succeeds for exactly that key, digest and
   context? Is the `sha3` patch semantically identical to upstream?
5. For lot B: are the Solidity verifiers exactly FIPS 204 / FIPS 205 verification, with no accepting or reverting
   corner case?

## Out of scope

SP1 itself (zkVM, recursion, Groth16 wrap circuit and its setup), the `SP1VerifierGroth16` contract, the `fips204`
crate, gnark, Robinhood Chain, the website, server and CLI. Tell us if you think any of these should be in scope for
the answers above to hold, and what that would cost.

## What you get from us

- Specification: `docs/spec.md`; threat model: `docs/audit/THREAT-MODEL.md`; internal review:
  `docs/audit/INTERNAL-REVIEW-ZK.md`; static analysis (Slither, Aderyn) for lot B: `docs/audit/static-analysis-report.md`.
- Tests: 174 Foundry tests (unit, fuzz, invariant, NIST ACVP vectors), fork tests against the real SP1 verifier with two
  real proofs; `DEV-HANDOFF.md` reproduces everything, including proving in CI.
- Deployed instances on mainnet (all Sourcify-verified): ZK factory `0x438c160C67875547cD40D7dc89db1Fe351d51a22`,
  proof verifier `0x51ff6502B4eE36013808caD93A1855Ed21fE9F08`, SP1 verifier `0x359654101a6ac2134CFFbbF110B930438a0DfBe8`;
  the rest are listed in `README.md`.
- A maintainer who answers questions during the engagement.

## What we would like in your reply

1. Price for lot A, and separately for lot B (or A + B).
2. Person-days, team size, and the earliest start date.
3. The team's experience with zkVM applications (SP1 or RISC Zero), Groth16 verifiers and post-quantum signature
   schemes.
4. Whether the guest Rust code and the `sha3` patch are covered by the same team.
5. Whether a fix review is included, and your report format and publication terms (we intend to publish the report).

Contracts have no owner and cannot be upgraded: a confirmed issue is fixed by deploying new contracts and moving
accounts, so findings that change deployed behaviour matter more to us than style.
