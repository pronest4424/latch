# Internal security review: ZK account (2026-12-15)

**This is an internal review, not an audit.** It was done by the same team (and tools) that wrote the code. It does not
replace an independent audit, and nothing in Latch may be called "audited" on the strength of it. It records what was
checked before the mainnet deployment, what was found and what was changed.

## Scope

| Code | Files |
|---|---|
| Solidity (187 SLOC) | `contracts/src/LatchZKAccount.sol`, `contracts/src/LatchZKAccountFactory.sol`, `contracts/src/verifiers/LatchMLDSAProofVerifier.sol`, `contracts/src/interfaces/IProofVerifiers.sol`, read together with the unchanged `LatchAccountBase.sol`, `LatchMLDSAKey.sol`, `utils/MinimalProxy.sol`, `utils/SSTORE2.sol` |
| SP1 guest (the vkey pins it) | `research/zk-mldsa-groth16/lib/src/lib.rs`, `research/zk-mldsa-groth16/program/src/main.rs`, `research/zk-mldsa-groth16/vendor/sha3-0.10.9-sp1.diff` |
| Deployment | `contracts/script/DeployZK.s.sol`, `research/zk-mldsa-groth16/contracts/script/DeploySP1Verifier.s.sol`, `.github/workflows/zk-mldsa-proof.yml`, `research/zk-mldsa-groth16/script/build.rs` |

Reviewed at commit `b51403f..f1ad4bc` (branch `zk-account`); fixes in `c027ea5`.

Not reviewed (trusted): the `fips204` 0.5.1 crate, SP1 6.10.0 (zkVM constraints, the keccak precompile, recursion,
the Groth16 wrap circuit and its setup), Succinct's `SP1VerifierGroth16` v6.1.0 contract, gnark.

## Method

- Two reviewers working independently from the author's reasoning: one on the Solidity, one on the guest and the sha3
  patch. Each was given the code and the questions, not the author's conclusions.
- Solidity: proof-of-concept Foundry tests against a local `SP1VerifierGroth16` v6.1.0 and the real testnet proof;
  fuzzing of the caller-chosen gas (1k to 3M) against bad proofs; `forge inspect` storage layout.
- Guest: native tests (noble and NIST ACVP sigVer vectors) in debug and release; the vendored sha3 run with its zkVM
  branch emulated (syscall replaced by `keccak::f1600` with a counter), against the crate's full KAT suite (SHA3, SHAKE,
  Keccak, cSHAKE, TurboSHAKE); bit flips over c~ and the hint, wrong lengths, ctx and message-boundary variants.

## Findings

| ID | Severity | Finding | Status |
|---|---|---|---|
| M-1 | Medium | The program vkey could not be reproduced from source: the guest was built outside Docker with an unpinned toolchain, and `DeployZK` took the vkey from an environment variable copied from a CI log. A wrong vkey (e.g. of a program that always commits `true`) would have gone unnoticed. | **Fixed.** Guest built in `ghcr.io/succinctlabs/sp1:v6.10.0` with `--locked` (`script/build.rs`), `sp1up --version v6.10.0`, `sp1-zkvm = "=6.10.0"`; the vkey is committed in `program/vkey.txt`; CI fails when the built vkey differs; `DeployZK` reads only that file. |
| L-1 (Solidity) | Low | Proof bytes are malleable: SP1's `abi.decode` ignores trailing bytes and Groth16 proofs can be re-randomised, so ERC-1271 "signatures" of a ZK account are not unique. `executeWithProof` is not affected (nonce). | **Fixed in part.** Only the exact 356-byte layout is accepted. Re-randomisation cannot be prevented on-chain; NatSpec and spec state that ERC-1271 consumers must not deduplicate by `keccak256(sig)`. |
| L-2 (Solidity) | Low | `SP1_VERIFIER` was only checked for having code. A misconfigured gateway, proxy or never-reverting contract would have made every proof valid, with no upgrade path. | **Fixed.** The constructor requires `VERIFIER_HASH() == 0x4388a21c…e696` (v6.1.0) and that a well-formed bogus proof reverts (probe capped at 500k gas). |
| L-1 (guest) | Low | Lockfiles were committed but not enforced; the CI only printed the sha3 entry. | **Fixed.** `--locked` everywhere; CI asserts that sha3 0.10.9 is the vendored path dependency. |
| I-1 | Info | `LatchZKAccountFactory` salts and emits the raw `recoveryDelay` when `guardian == 0`, though the account stores 0. | Accepted: harmless and identical to the deployed `LatchAccountFactory`, which the SDK mirrors. |
| I-2 | Info | The guardian can front-run `executeWithProof` with `disableProofs()`, forcing the owner to the ~2.57M-gas signature path. | Accepted: by design (the guardian is already more powerful through recovery); no funds at risk. |
| I-3 | Info | A caller forwarding too little gas gets `false` for a valid proof (ERC-1271 with small stipends). | Documented in NatSpec. `executeWithProof` reverts whole, so no nonce is lost. |
| I-4 | Info | Native tests do not exercise the vendored sha3; the syscall path is covered only by the CI execute stage (guest output == native output). | Accepted; emulated KAT run recorded above. |
| I-5 | Info | A doc comment in `lib.rs` named the research wrapper instead of `LatchMLDSAProofVerifier`. | Fixed. |

## Questions answered with no issue found

- `executeWithProof` cannot run an operation the key holder did not sign: the public values are rebuilt on-chain as
  `abi.encode(_keyHash, digest, true)`; the digest binds tag, chain id, account, nonce, deadline and calls; the nonce
  moves before any call; rotation and recovery change `_keyHash` (recovery also moves the nonce); SP1 v6.1.0 binds the
  vkey (so ctx "latch/v1"), rejects a non-zero exit code and pins the vk root.
- ERC-1271 length dispatch: a 2,420-byte blob always goes to ML-DSA; nothing else is ever read as a signature; with
  proofs off the proof path is closed.
- The gas cap and try/catch cannot turn a bad proof into acceptance (63/64 rule only shrinks the SP1 call's gas; the
  parameterless `catch` copies no return data).
- Initialisation: the implementation is locked in its constructor; clones are created and initialised in one
  transaction. Storage: `_proofsEnabled` sits alone in slot 11, after the inherited slots 0–10.
- The guest commits `valid = true` only for a valid FIPS 204 ML-DSA-44 signature over exactly the hashed 1,312-byte
  key, the 32-byte digest and ctx "latch/v1"; malformed input gives `false` or a panic (non-zero exit code, rejected
  on-chain). The public values are exactly `abi.encode(bytes32, bytes32, bool)`.
- The sha3 patch changes only the 24-round permutation; TurboSHAKE (12 rounds) stays in software; no Keccak path
  escapes the patch.

## What remains

An independent audit (`docs/audit/AUDIT-SCOPE.md`, ZK addendum), and the trusted components listed under Scope.
