# Audit scope

Status: **not audited.** This file prepares the repository for an independent review. Nothing in it is a review
result. Only a report published by an independent auditor can say "audited".

## Freeze

| | |
|---|---|
| Repository | https://github.com/pronest4424/latch |
| Code commit at scope freeze | `524d6770e043db3d0ff36e4b0570418f35d73594` (2026-12-13), the last commit that changed `contracts/src/` |
| v1 contracts first written in | `9357920` (unchanged since: same source, same bytecode, same gas) |
| Compiler | solc `0.8.28`, `evm_version = paris`, optimizer on, 200 runs, `via_ir = false`, `bytecode_hash = none`, `cbor_metadata = false` (see `contracts/foundry.toml`) |
| Build / test tool | Foundry (`forge`) |
| Chains | Robinhood Chain mainnet (4663) and testnet (46630) |

Re-freeze (new commit hash here) before handing over if anything under `contracts/src/` changes.

## In scope

SLOC = lines that still hold code after removing comments and blank lines, counted with
`node scripts/sloc.mjs <files>` (the script is in the repo).

| File | Lines | SLOC | Notes |
|---|---:|---:|---|
| `src/verifiers/MLDSA44Verifier.sol` | 896 | 783 | FIPS 204 ML-DSA-44 verify, expandKey, verifyExpanded. Mostly inline assembly; Keccak-f / SHAKE in Yul. |
| `src/verifiers/SLHDSASha2128sVerifier.sol` | 203 | 145 | FIPS 205 SLH-DSA-SHA2-128s verify, SHA-256 precompile. |
| `src/LatchMLDSAKey.sol` | 59 | 36 | Key holder: public key and expanded key in one SSTORE2 blob. |
| `src/LatchAccountBase.sol` | 333 | 258 | Execute, nonce, deadline, ERC-1271, daily limit, guardian recovery. |
| `src/LatchAccount.sol` | 52 | 31 | ML-DSA account. |
| `src/LatchHybridAccount.sol` | 112 | 79 | ML-DSA AND SLH-DSA account. |
| `src/LatchController.sol` | 178 | 127 | Timelocked admin controller (queue, execute, cancel). v1, unchanged. |
| `src/LatchControllerV2.sol` | 121 | 66 | v1 plus a cold key that can only call `pause()` (break-glass). |
| `src/LatchSafeGuard.sol` | 161 | 91 | Safe v1.3 / v1.4 transaction guard requiring an ML-DSA-44 co-signature. |
| `src/LatchBatchVerifier.sol` | 89 | 58 | Stateless: several signatures in one call, stops at the first bad one. |
| `src/LatchAccountFactory.sol` | 67 | 50 | CREATE2 + ERC-1167. |
| `src/LatchHybridFactory.sol` | 79 | 65 | CREATE2 + ERC-1167. |
| `src/LatchControllerFactory.sol` | 44 | 30 | CREATE2 + ERC-1167. |
| `src/LatchControllerV2Factory.sol` | 45 | 30 | CREATE2 + ERC-1167. |
| `src/utils/SSTORE2.sol` | 43 | 28 | Data contracts for key blobs. |
| `src/utils/MinimalProxy.sol` | 28 | 19 | ERC-1167 init code, deploy, predict. |
| `src/interfaces/IVerifiers.sol` | 26 | 18 | |
| `src/interfaces/ISafe.sol` | 54 | 39 | Subset of the Safe interfaces the guard uses. |
| **Total** | **2,590** | **1,953** | |

### Deployed instances of the in-scope code

| Contract | Mainnet (4663) | Testnet (46630) |
|---|---|---|
| MLDSA44Verifier | `0xA6b0030835075dD4eCF864Cf0277Fc526d566eBF` | `0xca16192c151d59ad4388e5cb56F8B300F3132FBe` |
| SLHDSASha2128sVerifier | `0x07CC6Ab286E3408Cf65708ce218B4C6d7316BceE` | `0xe8e72FED3e61E396B755F267d0E2Bc6170BBDeb6` |
| LatchAccountFactory | `0x11fe155Bbf83558D4d198C5eB88fDA4644d4120e` | `0x3EE9DCe4a2bc8f17Eea59c0132Abf74E349b8d4f` |
| LatchHybridFactory | `0xd8782178acC8607cE41BCD6731CfcA14cc60eEe6` | `0x527772B219FAeCA06bCe31bBDca05EADF126Ca53` |
| LatchControllerFactory | `0x63fF4312D177E5417914C305f753f9F57ECa452c` | `0x07A14638CC056DA59286802C5E35375faD7C64Ca` |
| LatchControllerV2Factory | `0x431144B4239D9469C546383727e2bde409566651` | `0x0DAf6032027a1416E5E0d7f1A12711b064043BaD` |
| LatchBatchVerifier | `0x964371285Cf299C1e07d79fb65555FCCB0FBdA61` | `0x67aBb552a6D05F74F80421Afd085feA11E1F2934` |
| LatchAccount (implementation) | `0x77bd6F9E7F5215FF097edB3Dd0FfE52790cbD6bC` | `0x3eA77BC9e27260beB5B418E8eB7c20772415E713` |
| LatchHybridAccount (implementation) | `0xE3c6c40b62b2A9a31A65Bd48c6A1Fc10688737C6` | `0x44bfe8472bE5473C5833ebd094F66A16E9d0e30E` |
| LatchController (implementation) | `0x9D6B251Be56BA5Fc40ADF7c49E64246Aad626171` | `0x2ce6d35E2D37682Bb865CB03a29bDE380525d1E6` |
| LatchControllerV2 (implementation) | `0xb89b5873874021c567853f5217667d173794Dfe5` | `0x1aD286F7236638987945CA99764F622a2CCc71Ed` |

All are source-verified on Sourcify (`match`: creation and runtime bytecode match; not `exact_match` because the
build drops the CBOR metadata hash). LatchSafeGuard has no shared deployment: each Safe deploys its own.
None of the contracts has an owner or an upgrade path; a finding in deployed code is fixed by deploying new
contracts, not by upgrading.

## Addendum: ZK account (added 2026-12-15, frozen at `b83f894`)

New contracts that let an account authorise an operation with an SP1 Groth16 proof of its ML-DSA-44 signature
instead of the signature itself. They do not change any file in the frozen scope above (they reuse
`LatchAccountBase`, `LatchMLDSAKey`, `MinimalProxy` and `SSTORE2` unchanged). Frozen at commit
`b83f894f8fb49eee0195b5a7177389a9899d68ee` (merge of PR #2, 2026-12-15): the code deployed on mainnet (factory
`0x438c160C67875547cD40D7dc89db1Fe351d51a22`, proof verifier `0x51ff6502B4eE36013808caD93A1855Ed21fE9F08`) and the
guest whose vkey is in `research/zk-mldsa-groth16/program/vkey.txt`. Re-freeze if any of these files change.

| File | Lines | SLOC | Notes |
|---|---:|---:|---|
| `src/LatchZKAccount.sol` | 122 | 74 | `LatchAccount` + `executeWithProof`, proof switch (owner on/off, guardian off only), ERC-1271 length dispatch. |
| `src/LatchZKAccountFactory.sol` | 84 | 66 | CREATE2 + ERC-1167; salt also binds `proofsEnabled`. |
| `src/verifiers/LatchMLDSAProofVerifier.sol` | 84 | 37 | Exact 356-byte proofs; rebuilds the 96-byte public values; calls an SP1VerifierGroth16 pinned by `VERIFIER_HASH` (v6.1.0) with a 500k gas cap; never reverts. |
| `src/interfaces/IProofVerifiers.sol` | 21 | 10 | `ISP1Verifier`, `ISP1VerifierWithHash` and `IMLDSAProofVerifier`. |
| **Solidity total** | **311** | **187** | |

The request for quotes sent to audit firms is [`AUDIT-RFQ.md`](AUDIT-RFQ.md). An internal review of this addendum (not an audit) and the changes it led to are in `docs/audit/INTERNAL-REVIEW-ZK.md`.
The guest is built reproducibly (Docker image `ghcr.io/succinctlabs/sp1:v6.10.0`, `--locked`); its vkey is committed in
`research/zk-mldsa-groth16/program/vkey.txt` and checked by CI.

The proof is only as good as the program it proves. The verification key pins this Rust code, so it is part of the
ZK review even though it does not run on-chain:

| File | What to check |
|---|---|
| `research/zk-mldsa-groth16/lib/src/lib.rs` | ML-DSA-44 verify with ctx "latch/v1" over a 32-byte digest; public-value encoding matches `abi.encode(bytes32, bytes32, bool)`; malformed input gives `valid = false`, never a panic that could be confused with acceptance. |
| `research/zk-mldsa-groth16/program/src/main.rs` | Reads exactly (pk, digest, sig), commits exactly the 96 bytes. |
| `research/zk-mldsa-groth16/vendor/sha3-0.10.9-sp1.diff` | 66-line diff against crates.io sha3 0.10.9: Keccak-f[1600] through SP1's `keccak_permute` syscall on the zkVM target only, as in Succinct's own sha3 0.10.8 patch. |

Third-party code the ZK path trusts and that this audit does not cover: the `fips204` crate 0.5.1, SP1 6.10.0 (zkVM,
recursion, circuits v6.1.0) and its `SP1VerifierGroth16` contract, gnark's Groth16 and the circuit's trusted setup.

Questions for the reviewer:

1. Can `executeWithProof` run an operation the key holder did not sign (wrong digest, wrong account, another
   chain, an old nonce, a rotated key)?
2. Can the ERC-1271 length dispatch be abused, e.g. a 2,420-byte blob that is a valid proof or a short blob read as a
   signature?
3. Can the gas cap or the try/catch in `LatchMLDSAProofVerifier` turn a bad proof into acceptance under any gas
   amount the caller chooses?
4. Does the guest commit `valid = true` only when FIPS 204 verification succeeds for exactly those (pk, digest)?

## Out of scope

- `research/zk-mldsa-groth16/` except the three files named in the ZK addendum (benchmarks, the host script, the
  research wrapper `LatchGroth16Verifier`, CI workflow).
- Off-chain code: `src/lib/server/watchtower.ts` and the watchtower API routes, `src/lib/inspect/` (inspector and
  migration plan), the badge, credits and every other server route.
- The front end (React / Next.js).
- `latchkit` CLI and SDK (`cli/`, `src/lib/latch/`): to be reviewed separately, with the keyfile format.
- `contracts/script/` (deploy and demo scripts) and `contracts/test/`.
- Robinhood Chain itself (sequencer, bridge, L1 posting) and the Safe contracts.

## Decisions already taken

- **Break-glass as a separate contract (brief §3.2, option b): done.** `LatchController.sol` is byte-identical to the
  v1 that is deployed and verified; the cold key and `breakGlassPause` live in `LatchControllerV2.sol` (inherits
  v1) with its own factory. The v1 surface and the v2 additions can be reviewed and reported on separately.
- The guard is per Safe and binds its Safe address at construction.

## What the reviewer gets

| | Where |
|---|---|
| Specification | `docs/spec.md`, `content/docs/latch-*.md` |
| Threat model | `docs/audit/THREAT-MODEL.md` |
| Static analysis, triaged | `docs/audit/static-analysis-report.md` |
| Unit, fuzz, end-to-end and fork tests | `contracts/test/` (`forge test`) |
| Invariant tests | `contracts/test/invariants/` |
| NIST ACVP vectors | `contracts/test/ACVP.t.sol`, `node scripts/acvp-report.mjs` |
| Gas | `node scripts/build-evidence.mjs`, `src/data/evidence.json` |
| How to reproduce everything | `DEV-HANDOFF.md` |

## Questions we would like answered

1. Is `MLDSA44Verifier` exactly FIPS 204 ML-DSA-44 verification (external interface, pure mode, context string),
   including every rejection rule (hint encoding, norm bounds, malformed lengths), with no input that makes it revert
   instead of returning false, and no input that is accepted wrongly?
2. Same for `SLHDSASha2128sVerifier` and FIPS 205.
3. Can any path in `LatchAccountBase` move value or change admin state without a valid signature over the current
   digest? (The invariant tests say no; we want an independent answer.)
4. Can the guard's co-signature extraction (`_extractCoSignature`, `msg.data` slicing in `checkTransaction`) be fooled
   by a crafted `signatures` layout, or disagree with how Safe reads its own signatures?
5. Can the cold key in `LatchControllerV2` do anything other than call `pause()` with no arguments and no value?
6. Storage layout and initialisation of the ERC-1167 clones: can an implementation or a clone be initialised twice or
   by someone other than the factory call that created it?
