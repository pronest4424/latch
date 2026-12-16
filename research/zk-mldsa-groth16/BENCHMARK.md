# BENCHMARK: zk-mldsa-groth16

## 00000. Same path through the site's UI and the CLI (2026-12-16)

The console UI and `latchkit`, end to end in production (`contracts/deployments/e2e-zk-4663.ui-job.json`):

1. In a headless browser on the production site, the e2e account's key file was imported on the account page, the
   operation (send 0.00001 ETH, nonce 3) signed in the sign dialog, and "Pay with a proof" requested job
   `f0c5a7o8Ue5RSBt5` ([run 49606134526](https://github.com/pronest4424/latch/actions/runs/49606134526)).
2. Proved in **1,863 s**, **39 minutes** from request to proof; the page then showed "Proof ready" and "Send with proof".
3. `latchkit prove status` and `latchkit calldata zk --job f0c5a7o8Ue5RSBt5` wrote the calldata; the owner's wallet sent
   it with `cast send`: tx `0x2e98ba32…b8b4`, block 139,630,202, **286,381 gas**, 708 calldata bytes, about 22.6 hours
   after the request (the proof's deadline was 24 hours). Account nonce 3 → 4.

## 0000. Proof requested from the production site (2026-12-15)

The console's "Pay with a proof" path, end to end in production
(`contracts/deployments/e2e-zk-4663.console-job.json`):

1. A request signed with the e2e account's key went to `https://www.latchlabs.tech/api/zk-proofs`; the server checked
   it on-chain (official ZK account, proofs on, digest at nonce 2, ML-DSA-44 signature) and started
   `zk-account-proof.yml` itself ([run 49591463694](https://github.com/pronest4424/latch/actions/runs/49591463694)).
2. The run fetched the job, built the guest in Docker, matched `program/vkey.txt`, proved in **2,116 s**, and posted the
   proof; the server accepted it after an on-chain `verifyProof`. **49 minutes** from request to proof.
3. The owner's wallet sent `executeWithProof`: tx `0x7ebc2e50…d097`, block 138,847,091, **285,078 gas**, 708 calldata
   bytes, 54 minutes after the request.

## 000. ZK account on Robinhood Chain mainnet (2026-12-15)

After an internal review (`docs/audit/INTERNAL-REVIEW-ZK.md`, not an audit) the fixed contracts were deployed on
mainnet by the owner's key, with the guest built reproducibly (Docker `sp1:v6.10.0`, `--locked`; vkey
`0x004153242bc03f8df5344d334e58e45b5c78737d5d670caa2fd27cadc8f7dd0c` in `program/vkey.txt`, matched by two separate CI
builds). Record: `contracts/deployments/e2e-zk-4663.json`.

| | |
|---|---|
| SP1VerifierGroth16 v6.1.0 (runtime byte-identical to testnet `0xa9b1…a0Df`) | `0x359654101a6ac2134CFFbbF110B930438a0DfBe8` |
| LatchMLDSAProofVerifier | `0x51ff6502B4eE36013808caD93A1855Ed21fE9F08` |
| LatchZKAccountFactory / implementation | `0x438c160C67875547cD40D7dc89db1Fe351d51a22` / `0x0875E755576c527B59Ae71308e864dec39067D36` |
| e2e account | `0x11888aa62CFc5ef79324AA96428C1567257542E8` |
| `executeWithProof`, send 0.00005 ETH, nonce 0 | **301,654 gas**, 708 calldata bytes, tx `0x303931c3…2335` |
| `execute` (ML-DSA-44 on-chain), same operation, nonce 1 | 2,572,673 gas, 2,756 calldata bytes, tx `0xb46d66dc…b898` |
| Ratio | **8.5x** |
| Proving (run 49524081496, 4 vCPU CPU prover) | 2,168 s |

All four contracts are Sourcify `match`. `npx tsx scripts/demo/zk-account.ts --network mainnet` re-reads both
receipts and re-checks the proof (and a one-bit-flipped copy) by `eth_call`.

## 00. Keccak precompile, phase timings and the ZK account on testnet (2026-12-15)

**Keccak precompile.** fips204 0.5.1 needs sha3 0.10.9 (with `zeroize`); Succinct's patch exists only for 0.10.8, so
the same three edits were applied to sha3 0.10.9 (`vendor/sha3-0.10.9-sp1.diff`). Every Keccak-f[1600] in SHAKE128,
SHAKE256 and Keccak-256 then runs as SP1's `keccak_permute` syscall. The execute stage checks guest output against the
native library for every fixture, a tampered signature and the account input; all match.

| | before (run 49345956436) | with the patch (runs 49500307161, 49502430469) |
|---|---:|---:|
| RISC-V instructions, fixture case 0 | 1,712,313 | **951,328 (-44.4%)** |
| Syscalls | 0 | 129 (`keccak_permute`) |
| Program vkey | `0x007897da…5835` | `0x004f0e4ce92ca6df4d7b31f66369f69a819cf859789575367748e27cda58cd68` |
| Groth16 proving, wall | 1,413.8 s on Intel Xeon Platinum 8573C (4 vCPU) | **1,939.5 s** on AMD EPYC 9V74 (4 vCPU) |

**The proving time did not go down.** The two runs landed on different CPUs, so the wall times cannot be compared
directly, but the phase log of the second run (`RUST_LOG=info`) shows why fewer instructions do not help much on this
machine:

| Phase (run 49502430469) | Time | Depends on the program? |
|---|---:|---|
| core + compress + shrink | ~7.5 min | yes (shards scale with instructions) |
| wrap (STARK into the BN254-friendly field) | ~17.5 min (`time.busy` 223 s, `time.idle` 606 s; memory at 99%) | no |
| download of the Groth16 circuit artifacts | ~2.3 min | no (now cached by the workflow) |
| Groth16 prove in the `sp1-gnark` container | ~5.0 min | no |

The fixed stages are bound by the runner's 16 GB of RAM (swap in use; SP1 logs "Memory usage is high … we recommend
using the prover network"). Getting to seconds or a few minutes needs hardware, not program changes: a machine with
enough RAM to avoid swap, a CUDA GPU (`--features cuda`, SP1_PROVER=cuda), or the Succinct Prover Network
(`-f prover=network`, needs a requester key funded with PROVE). None of those was available for this run, so none is
measured here.

**ZK account end to end on Robinhood Chain testnet** (`contracts/deployments/e2e-zk-46630.json`):

| | |
|---|---|
| LatchMLDSAProofVerifier (SP1VerifierGroth16 v6.1.0 + vkey `0x004f0e4c…`) | `0x7596DbCae596e6FE41714267977d9b6780d69FBD` (Sourcify match) |
| LatchZKAccountFactory / implementation | `0x322DB9c8661b1ac3e5f76cF6fce3Df8398A45e7C` / `0x3BAf70f9ebfe7dA0379a51196AF09f3C1Bd7140d` (match) |
| Account | `0x0951C7ff6d418fC200a19adfaAEB1155BFd5013d` |
| `executeWithProof`, send 0.00005 ETH, nonce 0 | **298,203 gas**, 708 calldata bytes, tx `0xe3e957f4…eeef` |
| `execute` (ML-DSA-44 signature on-chain), same operation, nonce 1 | 2,571,918 gas, 2,756 calldata bytes, tx `0xa7c0aed0…548b` |
| Ratio | **8.6x** |
| `verifyProof` inside `LatchMLDSAProofVerifier`, real proof, cold (fork test) | 227,692 gas |

The proof was made for the account's own `executeDigest` (nonce 0) with `-f input=inputs/zk-account-46630.json`, and
checked with an `eth_call` against the deployed verifier before it was sent.

## 0. Result with a real ML-DSA-44 proof (2026-12-14)

A real Latch ML-DSA-44 signature (`contracts/test/fixtures/mldsa44.json` case 0, context `latch/v1`) was verified
inside SP1 and the proof wrapped in Groth16 on GitHub Actions (run 49345956436, workflow
`.github/workflows/zk-mldsa-proof.yml`), then verified on-chain on Robinhood Chain testnet.

| | Value | Where measured |
|---|---:|---|
| **Transaction gas, `LatchGroth16Verifier.verify` (ZK path)** | **277,176** | Robinhood Chain testnet, `eth_estimateGas` (21k base + 2,020 bytes calldata + execution) |
| Transaction gas, Latch `MLDSA44Verifier.verifyExpanded` (what accounts use), same signature | 2,753,095 | same, 18,180 bytes calldata |
| Transaction gas, Latch `MLDSA44Verifier.verify` from the bare key, same signature | 9,474,844 | same, 4,068 bytes calldata |
| Ratio | **9.9x** less than verifyExpanded, **34.2x** less than the bare-key path | derived |
| Execution gas, `SP1VerifierGroth16` v6.1.0 `verifyProof` (cold) | 226,030 | Foundry, `test_gas_realLatchMldsaProof_ifPresent` |
| Execution gas, `LatchGroth16Verifier.verify` end to end (cold) | 232,304 | same |
| Same proof with the digest changed by one bit | `false` (277,179 gas) | testnet and Foundry |
| Proof size | 356 bytes | |
| RISC-V instructions for one ML-DSA-44 verify in SP1 | 1,712,313 (case 0), 1,712,867 (case 15), 1,712,096 (tampered, `valid=false`) | `cargo run --release -- execute` on the runner |
| Proving time, core + compress + shrink + Groth16 wrap | **1,413.8 s (23.6 min)**; 24 min 42 s wall incl. setup and verify | `cargo run --release -- prove --system groth16` |
| Prover machine | GitHub-hosted `ubuntu-latest`: 4 vCPU Intel Xeon Platinum 8573C, 15 GiB RAM + 16 GiB swap added; CPU use 277 %, peak RSS of the host process 15.4 GB | `/usr/bin/time -v` |
| Toolchain | sp1-sdk 6.10.0 (circuit v6.1.0), `succinct` rustc 1.96.0-dev, Groth16 wrap in the `sp1-gnark` Docker image | |
| Program vkey | `0x007897da02a165238327675bbf3e504d1488156a79dde291b6bca12a639a5835` | `cargo run --release -- vkey` |

Deployed on Robinhood Chain testnet (46630), both Sourcify `match`:
- `SP1VerifierGroth16` v6.1.0: `0xa9b1577019BC6B5963f7b7EEe7d848E42A6Ea0Df`
- `LatchGroth16Verifier` (bound to the vkey above): `0x8b8B0492d2bbf532ffB1E44D972EeAB860db2411`

Reproduce the on-chain numbers (read-only, nothing sent):
`node research/zk-mldsa-groth16/onchain-gas.mjs 0x8b8B0492d2bbf532ffB1E44D972EeAB860db2411`.
The proof is in `contracts/test/fixtures/latch-mldsa44-groth16-fixture.json`.

What this does and does not show: on-chain verification of an ML-DSA-44 signature drops by about 10x against Latch's
cheapest Solidity path, and the proof is bound to the key hash and the digest. The price is off-chain: about 24
minutes of a 4-core machine per signature today, and two more trust assumptions (SP1's circuit and the Groth16
setup, section 3). Research only: not audited, not used by any Latch account.

The sections below are the earlier measurements made on Windows before a real proof existed; section 2 is updated.

Every number in the tables below comes from a command that was run on this machine, and the command and its output
are shown. Anything that could not be run is in the "Not measured" section, with the reason and the exact commands.
Numbers marked **derived** are arithmetic on measured numbers and say so.

Machine: AMD Ryzen 7 5700U with Radeon Graphics (8 cores / 16 threads, `MaxClockSpeed` 1801 MHz as reported by
Windows), 15.4 GB RAM, Windows 11 Home 10.0.26300, on AC power, "Balanced" power plan.
Toolchains: Foundry `forge 1.8.1` (982849d), solc 0.8.28, rustc 1.100.1 (see 1.1 for how that changed mid-task).

## 1. Measured

| # | what | number | command |
|---|---|---|---|
| M1 | ML-DSA-44 verify, native, decode pk + verify (fips204 0.5.1) | 115.2 / 115.6 / 136.4 µs (median, 3 runs) | `cargo run --release -p latch-mldsa-zk-bench --bin bench` |
| M2 | ML-DSA-44 verify, native, pre-decoded pk | 91.8 / 90.9 / 105.7 µs | same |
| M3 | ecrecover, native, libsecp256k1 (secp256k1 0.31.1 / secp256k1-sys 0.11.0) recover + keccak | 68.1 / 76.2 / 77.9 µs | same |
| M4 | ecrecover, native, k256 0.13.4 `recover_from_prehash` + keccak | 224.5 / 249.9 / 258.7 µs | same |
| M5 | SP1VerifierGroth16 **v6.0.0** `verifyProof`, real proof, gas used inside the call | **221,635** | `forge test --mt test_gas_sp1Groth16V600_realFixtureProof -vvvv` (frame gas); `forge test --gas-report` (median) |
| M6 | same call, measured from the caller with `gasleft()` (cold account + argument copy included) | 226,465 | `forge test --mt test_gas_sp1Groth16V600_realFixtureProof -vv` |
| M7 | Groth16 proof size (SP1 v6 `proof.bytes()`) | **356 bytes** (4 selector + exitCode + vkRoot + nonce + 8 × 32) | asserted in the same test |
| M8 | `LatchGroth16Verifier` wrapper overhead (wrapper → accept-all mock, minus mock called directly, both cold) | **11,512** | `forge test --mt test_gas_wrapperOverhead -vv` |
| M9 | malformed (off-curve) proof sent straight to SP1VerifierGroth16 with 10,000,000 gas | 9,720,307 burned | `forge test --mt test_realFixtureProof_tamperedProofReverts -vv` |
| M10 | the same kind of proof through the wrapper (500k cap) with 10,000,000 gas | 549,093 total, returns `false` | `forge test --mt test_realV610Verifier_offCurveProofIsBoundedAndFalse -vv` |
| M11 | Latch pure-Solidity ML-DSA-44 `verifyExpanded` (comparison, **not measured here**: quoted) | 2,466,646 | from `src/data/evidence.json`, id `mldsa44.verifyExpanded` |

Derived from the rows above (arithmetic, not a single measured call):

- **D1. Wrapper + SP1 verifier, end to end, about 238,000 gas (226,465 + 11,512 = 237,977).** This assumes an ML-DSA
  proof costs the same as the Fibonacci fixture proof inside `verifyProof` (see 1.3 for why). It is not measured,
  because no ML-DSA proof exists yet.
- **D2. Compared with M11:** 2,466,646 / 237,977 ≈ 10.4x less execution gas. This uses the pure-Solidity verify from a
  stored expanded key. From the raw 1,312-byte key, `mldsa44.verify` is 9,326,301 (`evidence.json`).
- **D3. Calldata bytes (EIP-2028: 4 gas per zero byte, 16 per non-zero):**
  - the 356-byte fixture proof: 66 zero and 290 non-zero bytes, 4,904 gas;
  - an ML-DSA-44 signature (fixture case 0): 2,420 bytes, 38,288 gas;
  - the public key (case 0): 1,312 bytes, 20,956 gas, needed on both paths.

  Counted with the Python snippet in 1.3. This ignores any L2 data pricing on Robinhood Chain, which was not measured.

### 1.0 Native correctness tests

The tests use Latch's real fixtures, read in place from `contracts/test/fixtures`:

- `mldsa44.json`: 16 valid signatures from @noble/post-quantum. 2 of them are shaped exactly like Latch signatures
  (ctx "latch/v1", 32-byte message).
- `acvp-mldsa44.json`: 15 NIST ACVP sigVer vectors (3 valid, 12 invalid), each with its expected `ok`.

The tampered tests flip one bit in the c~, z and hint regions of the signature, and also try a truncated signature, an
extended one, another digest, another ctx and another key. All are rejected.

```
$ cargo test -p latch-mldsa-zk -- --nocapture
    Finished `test` profile [unoptimized + debuginfo] target(s) in 44.78s
     Running unittests src\lib.rs (target\debug\build\latch-mldsa-zk/0e12e1923246ab8c\out\latch_mldsa_zk-0e12e1923246ab8c.exe)
running 3 tests
test unit::public_values_roundtrip_and_strictness ... ok
test unit::keccak_empty_matches_ethereum ... ok
test unit::wrong_lengths_are_false_not_panic ... ok
test result: ok. 3 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
     Running tests\fixtures.rs (target\debug\build\latch-mldsa-zk/797e86cc7c1118e1\out\fixtures-797e86cc7c1118e1.exe)
running 5 tests
latch-shaped cases (ctx=latch/v1, 32-byte msg): 2
test latch_shaped_fixtures_verify_and_commit ... ok
test tampered_signature_is_rejected ... ok
test wrong_digest_ctx_or_key_is_rejected ... ok
test noble_fixtures_all_verify ... ok
ACVP: 3 valid accepted, 12 invalid rejected
test acvp_sigver_vectors_match_expected ... ok
test result: ok. 5 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.34s
   Doc-tests latch_mldsa_zk
running 0 tests
test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
```

The same 8 tests also passed earlier in the task under rustc 1.98.0. While `cargo check` ran in `script/`, a
`rust-toolchain` file copied from the SP1 template (since removed) made rustup update this machine's `stable`
toolchain to 1.100.1 and add `llvm-tools` and `rustc-dev`. Everything in this file was re-run on 1.100.1.

### 1.1 Native verify timing (M1 to M4)

Method (also in the header of `bench/src/main.rs`):

- **Build:** `cargo build --release` with opt-level 3, fat LTO and `codegen-units = 1`. Compiler `rustc 1.100.1
  (20ddd0171 2026-11-25)`, target x86_64-pc-windows-msvc. The program runs on a single thread.
- **ML-DSA-44 input:** Latch fixture `contracts/test/fixtures/mldsa44.json` case 0 (ctx "latch/v1", 32-byte digest),
  verified with fips204 0.5.1 `PublicKey::verify(msg, sig, ctx)`.
  - "Decode pk + verify" includes `PublicKey::try_from_bytes`, which unpacks t1 and runs its NTT. That is the
    stateless precompile shape `verify(pk, msg, ctx, sig)`.
  - "Pre-decoded" reuses the decoded key. That is comparable to Latch's `verifyExpanded`.
- **ecrecover input:** a fixed secp256k1 key signs a 32-byte prehash; we recover the key and then
  `keccak256(pubkey)[12..]` to get the address, as the precompile does.
  - **libsecp256k1** (C, through the `secp256k1` 0.31.1 crate) is the fair baseline. It is the library geth uses
    through cgo, and the default in revm/reth. That is general knowledge and was not re-checked for this report.
  - **k256** 0.13.4 is shown only for completeness. Its `recover_from_prehash` (ecdsa 0.16 `recovery.rs:313`) runs a
    full `verify_prehash` after recovering the key, so it does about twice the work. Do not use it for pricing.
- **Correctness first:** every timed call's result is `assert!`ed, so a fast failure path cannot be timed by mistake,
  and inputs and outputs go through `std::hint::black_box`.
- **Sampling:** at least 1 s of warm-up per operation, then 200 samples × 50 calls each (10,000 calls per row).
  Per-call time = sample time / 50. The output reports the median, mean, min, p95, max and standard deviation over the
  200 samples.
- **Conditions:** three runs back to back, on AC power with the Windows "Balanced" plan.
  - Frequency scaling and turbo were not pinned; that is not possible here without admin rights.
  - Background load (IDE, browser views) was 23% just before starting and 33 to 60% between runs.
  - Exploratory runs made earlier, while unrelated `cargo` builds were using every core, were discarded and are not
    reported.

```
$ cargo run --release -p latch-mldsa-zk-bench --bin bench     # x3, output appended to one file
rustc 1.100.1 (20ddd0171 2026-11-25)
2026-12-14T07:28:52Z
--- run 1 (load before: 43%) ---
== latch-mldsa-zk native bench ==
target: x86_64-windows | logical CPUs: 16 | profile: release | single-threaded

ML-DSA-44 verify (decode pk + verify)        median    115.22 us | mean    115.29 | min    100.86 | p95    118.13 | max    133.12 | sd    2.91 | 200 samples x 50 calls (+8551 warm-up calls)
ML-DSA-44 verify (pre-decoded pk)            median     91.81 us | mean     92.80 | min     85.69 | p95     98.37 | max    117.37 | sd    4.04 | 200 samples x 50 calls (+10316 warm-up calls)
ML-DSA-44 pk decode only (try_from_bytes)    median     19.21 us | mean     19.31 | min     18.58 | p95     19.90 | max     21.85 | sd    0.50 | 200 samples x 50 calls (+52619 warm-up calls)
ecrecover (k256 recover_from_prehash + keccak) median    224.52 us | mean    226.34 | min    209.91 | p95    240.08 | max    266.26 | sd    9.02 | 200 samples x 50 calls (+4426 warm-up calls)
k256 recover_from_prehash only               median    224.42 us | mean    224.80 | min    218.21 | p95    230.51 | max    238.45 | sd    3.08 | 200 samples x 50 calls (+4449 warm-up calls)
ecrecover (libsecp256k1 recover + keccak)    median     68.14 us | mean     67.45 | min     59.16 | p95     70.70 | max     90.57 | sd    3.12 | 200 samples x 50 calls (+15216 warm-up calls)

ratio (median) ML-DSA-44 full verify  / ecrecover libsecp256k1 : 1.691
ratio (median) ML-DSA-44 pre-decoded  / ecrecover libsecp256k1 : 1.347
ratio (mean)   ML-DSA-44 full verify  / ecrecover libsecp256k1 : 1.709
ratio (median) ML-DSA-44 full verify  / ecrecover k256         : 0.513
ratio (median) ML-DSA-44 pre-decoded  / ecrecover k256         : 0.409
--- run 2 (load before: 33%) ---
== latch-mldsa-zk native bench ==
target: x86_64-windows | logical CPUs: 16 | profile: release | single-threaded

ML-DSA-44 verify (decode pk + verify)        median    115.60 us | mean    112.62 | min    100.14 | p95    120.01 | max    130.73 | sd    6.04 | 200 samples x 50 calls (+8436 warm-up calls)
ML-DSA-44 verify (pre-decoded pk)            median     90.88 us | mean     91.11 | min     85.82 | p95     93.13 | max    112.18 | sd    2.89 | 200 samples x 50 calls (+10872 warm-up calls)
ML-DSA-44 pk decode only (try_from_bytes)    median     23.28 us | mean     24.14 | min     18.70 | p95     31.57 | max     35.53 | sd    3.96 | 200 samples x 50 calls (+44093 warm-up calls)
ecrecover (k256 recover_from_prehash + keccak) median    249.93 us | mean    256.15 | min    216.66 | p95    300.26 | max    375.91 | sd   26.30 | 200 samples x 50 calls (+3805 warm-up calls)
k256 recover_from_prehash only               median    254.25 us | mean    255.89 | min    227.54 | p95    275.62 | max    304.81 | sd   12.60 | 200 samples x 50 calls (+3822 warm-up calls)
ecrecover (libsecp256k1 recover + keccak)    median     76.16 us | mean     75.70 | min     68.70 | p95     81.71 | max     92.03 | sd    3.83 | 200 samples x 50 calls (+13225 warm-up calls)

ratio (median) ML-DSA-44 full verify  / ecrecover libsecp256k1 : 1.518
ratio (median) ML-DSA-44 pre-decoded  / ecrecover libsecp256k1 : 1.193
ratio (mean)   ML-DSA-44 full verify  / ecrecover libsecp256k1 : 1.488
ratio (median) ML-DSA-44 full verify  / ecrecover k256         : 0.463
ratio (median) ML-DSA-44 pre-decoded  / ecrecover k256         : 0.364
--- run 3 (load before: 60%) ---
== latch-mldsa-zk native bench ==
target: x86_64-windows | logical CPUs: 16 | profile: release | single-threaded

ML-DSA-44 verify (decode pk + verify)        median    136.44 us | mean    138.01 | min    121.36 | p95    150.91 | max    223.60 | sd   13.09 | 200 samples x 50 calls (+7674 warm-up calls)
ML-DSA-44 verify (pre-decoded pk)            median    105.65 us | mean    106.34 | min     96.91 | p95    118.07 | max    136.40 | sd    6.08 | 200 samples x 50 calls (+9231 warm-up calls)
ML-DSA-44 pk decode only (try_from_bytes)    median     21.20 us | mean     21.62 | min     19.80 | p95     24.23 | max     28.13 | sd    1.54 | 200 samples x 50 calls (+44329 warm-up calls)
ecrecover (k256 recover_from_prehash + keccak) median    258.74 us | mean    259.41 | min    229.81 | p95    277.43 | max    294.32 | sd   10.57 | 200 samples x 50 calls (+3775 warm-up calls)
k256 recover_from_prehash only               median    263.08 us | mean    262.76 | min    239.77 | p95    284.85 | max    317.40 | sd   12.39 | 200 samples x 50 calls (+3784 warm-up calls)
ecrecover (libsecp256k1 recover + keccak)    median     77.89 us | mean     77.12 | min     69.01 | p95     83.17 | max     91.56 | sd    4.30 | 200 samples x 50 calls (+13419 warm-up calls)

ratio (median) ML-DSA-44 full verify  / ecrecover libsecp256k1 : 1.752
ratio (median) ML-DSA-44 pre-decoded  / ecrecover libsecp256k1 : 1.356
ratio (mean)   ML-DSA-44 full verify  / ecrecover libsecp256k1 : 1.790
ratio (median) ML-DSA-44 full verify  / ecrecover k256         : 0.527
ratio (median) ML-DSA-44 pre-decoded  / ecrecover k256         : 0.408
load after: 56%
```

Summary (medians, µs):

| run | ML-DSA-44 decode+verify | ML-DSA-44 pre-decoded | pk decode | ecrecover libsecp256k1 | ecrecover k256 | ratio full / libsecp | ratio pre-decoded / libsecp |
|---|---|---|---|---|---|---|---|
| 1 | 115.22 | 91.81 | 19.21 | 68.14 | 224.52 | 1.691 | 1.347 |
| 2 | 115.60 | 90.88 | 23.28 | 76.16 | 249.93 | 1.518 | 1.193 |
| 3 | 136.44 | 105.65 | 21.20 | 77.89 | 258.74 | 1.752 | 1.356 |

**For the EIP draft:**

- On this CPU, one ML-DSA-44 verify with fips204 costs **about 1.5 to 1.75 times one libsecp256k1 ecrecover**
  including public-key decoding, and **about 1.2 to 1.36 times** with a pre-decoded key. These are the min and max of
  the within-run ratio of medians over the three runs.
- At ecrecover's 3,000 gas, time parity would put an ML-DSA-44 verify precompile at roughly **4,550 to 5,260 gas**
  with decoding, or 3,580 to 4,070 gas pre-decoded. This is **derived** arithmetic, not a gas measurement.
- Caveats:
  - This is one laptop CPU with uncontrolled frequency scaling: absolute times moved by up to 18% between runs.
  - fips204 is not the fastest ML-DSA implementation (it has no AVX2 path), so a precompile using an optimised
    library would likely be cheaper relative to ecrecover. That is not measured here.
  - Before pricing anything, re-run the same command on a quiet, fixed-frequency machine and on the client libraries
    a precompile would actually use.

### 1.2 Foundry tests and gas

Separate Foundry project in `contracts/`: solc 0.8.28, `evm_version = paris`, optimizer on with 200 runs, the same
settings as the main Latch project. Dependencies come from `bash script/fetch-deps.sh`: sp1-contracts `v6.1.1` =
`d3629729c3216eb51bd4859d027a8eb729399fa4`, and forge-std `v1.17.0` = `f3dae6e6ee381f25eb6a246f7da9b85c91a68219`.

```
$ forge test -vv
Ran 1 test for test/LatchRealProof.t.sol:LatchRealProofTest
[SKIP] test_gas_realLatchMldsaProof_ifPresent() (gas: 0)
Suite result: ok. 0 passed; 0 failed; 1 skipped; finished in 2.12ms (885.60µs CPU time)
Ran 5 tests for test/SP1Groth16Gas.t.sol:SP1Groth16GasTest
[PASS] test_VerifyProof_V6() (gas: 228694)
[PASS] test_gas_sp1Groth16V600_realFixtureProof() (gas: 242151)
Logs:
  SP1VerifierGroth16 v6.0.0 verifyProof, real fixture proof, gasleft delta: 226465
  proof bytes: 356
  public values bytes: 96
[PASS] test_realFixtureProof_otherVKeyReverts() (gas: 231448)
[PASS] test_realFixtureProof_tamperedProofReverts() (gas: 9724286)
Logs:
  tampered proof (off-curve point), gas burned of 10,000,000 forwarded: 9720307
[PASS] test_realFixtureProof_tamperedPublicValuesRevert() (gas: 231652)
Suite result: ok. 5 passed; 0 failed; 0 skipped; finished in 71.41ms (21.66ms CPU time)
Ran 9 tests for test/LatchGroth16Verifier.t.sol:LatchGroth16VerifierTest
[PASS] test_constructorChecks() (gas: 4092)
[PASS] test_expectedPublicValuesMatchRustGuestEncoding() (gas: 4573647)
[PASS] test_gas_wrapperOverhead() (gas: 1247331)
Logs:
  AcceptAll.verifyProof direct (cold), gas: 2772
  LatchGroth16Verifier.verify -> AcceptAll (cold), gas: 14284
  wrapper overhead, gas: 11512
[PASS] test_passesExactVKeyAndPublicValues() (gas: 1786487)
[PASS] test_realV610Verifier_badProofsReturnFalse() (gas: 2923466)
[PASS] test_realV610Verifier_offCurveProofIsBoundedAndFalse() (gas: 3244777)
Logs:
  wrapper + v6.1.0 verifier, off-curve proof, gas used of 10,000,000 given: 549093
[PASS] test_rejectsMalformedInputWithoutCallingVerifier() (gas: 1909395)
[PASS] test_selectorMatchesLatchIMLDSA44VerifierVerify() (gas: 273)
[PASS] test_verifierThatBurnsGasYieldsFalseNotRevert() (gas: 1862837)
Suite result: ok. 9 passed; 0 failed; 0 skipped; finished in 82.88ms (40.03ms CPU time)
Ran 3 test suites in 491.98ms (156.41ms CPU time): 14 tests passed, 0 failed, 1 skipped (15 total tests)
```

Frame gas of the successful `verifyProof` call (`forge test --mt test_gas_sp1Groth16V600_realFixtureProof -vvvv`, trimmed):

```
    ├─ [221635] SP1Verifier::verifyProof(0x004a55ed3c7a07d0233a027278a8b7ff8681ffbd5d1ec4795c18966f6e693090, 0x00000…
    │   ├─ [96] PRECOMPILES::sha256(…)
    │   ├─ [214641] SP1Verifier::verifyProof([…uint256[8] proof…], […5 public inputs…])
    │   │   ├─ [6000] PRECOMPILES::ecmul(…)      x5
    │   │   ├─ [150] PRECOMPILES::ecadd(…)       x5
    │   │   ├─ [181000] PRECOMPILES::ecpairing(…)
```

Precompiles account for 211,846 of the 221,635 gas:

- ecPairing with 4 pairs: 45,000 + 4 × 34,000 = 181,000 (EIP-1108);
- 5 × ecMul at 6,000 and 5 × ecAdd at 150, one per public input;
- sha256 over the 96-byte public values: 96.

`forge test --gas-report` (excerpt):

```
| lib/sp1-contracts/contracts/src/v6.0.0/SP1VerifierGroth16.sol:SP1Verifier Contract |                 |         |        |         |         |
+=============================================================================================================================================+
| Deployment Cost                                                                    | Deployment Size |         |        |         |         |
|------------------------------------------------------------------------------------+-----------------+---------+--------+---------+---------|
|                                                                            1533567 |            6888 |         |        |         |         |
|------------------------------------------------------------------------------------+-----------------+---------+--------+---------+---------|
|                                                                                    |                 |         |        |         |         |
|------------------------------------------------------------------------------------+-----------------+---------+--------+---------+---------|
| Function Name                                                                      | Min             | Avg     | Median | Max     | # Calls |
|------------------------------------------------------------------------------------+-----------------+---------+--------+---------+---------|
| verifyProof(bytes32,bytes,bytes)                                                   |          221633 | 2119692 | 221635 | 9711925 |       5 |
|------------------------------------------------------------------------------------+-----------------+---------+--------+---------+---------|
| verifyProof(uint256[8],uint256[5])                                                 |          214641 | 2107695 | 214666 | 9679862 |       5 |
╰------------------------------------------------------------------------------------+-----------------+---------+--------+---------+---------╯

| src/LatchGroth16Verifier.sol:LatchGroth16Verifier Contract |                 |       |        |        |         |
+==================================================================================================================+
| Deployment Cost                                            | Deployment Size |       |        |        |         |
|------------------------------------------------------------+-----------------+-------+--------+--------+---------|
|                                                          0 |            1788 |       |        |        |         |
|------------------------------------------------------------+-----------------+-------+--------+--------+---------|
|                                                            |                 |       |        |        |         |
|------------------------------------------------------------+-----------------+-------+--------+--------+---------|
| Function Name                                              | Min             | Avg   | Median | Max    | # Calls |
|------------------------------------------------------------+-----------------+-------+--------+--------+---------|
| VERIFY_GAS_LIMIT                                           |             239 |   239 |    239 |    239 |       1 |
|------------------------------------------------------------+-----------------+-------+--------+--------+---------|
| expectedPublicValues                                       |            1674 |  1674 |   1674 |   1674 |       4 |
|------------------------------------------------------------+-----------------+-------+--------+--------+---------|
| verify                                                     |            1289 | 65477 |   6559 | 537020 |      17 |
╰------------------------------------------------------------+-----------------+-------+--------+--------+---------╯

| test/Mocks.sol:AcceptAllSP1Verifier Contract |                 |     |        |     |         |
+===============================================================================================+
| Deployment Cost                              | Deployment Size |     |        |     |         |
|----------------------------------------------+-----------------+-----+--------+-----+---------|
|                                       111729 |             302 |     |        |     |         |
|----------------------------------------------+-----------------+-----+--------+-----+---------|
|                                              |                 |     |        |     |         |
|----------------------------------------------+-----------------+-----+--------+-----+---------|
| Function Name                                | Min             | Avg | Median | Max | # Calls |
|----------------------------------------------+-----------------+-----+--------+-----+---------|
| verifyProof                                  |             678 | 678 |    678 | 678 |       3 |
╰----------------------------------------------+-----------------+-----+--------+-----+---------╯
```

How to read the gas report:

- `verifyProof(bytes32,bytes,bytes)` on v6.0.0 has 5 calls. Min and median (221,633 / 221,635) are the full-pairing
  paths: the good proof, plus the wrong-vkey and wrong-public-values cases, which fail only at the final pairing
  result. Max (9,711,925) is the off-curve proof that burns all forwarded gas.
- `LatchGroth16Verifier.verify` max 537,020 is the off-curve proof stopped by the 500k cap.
- The wrapper's "Deployment Cost 0" is how forge reported it. It is not a measurement and is not used anywhere.

### 1.3 Which proof, and why its gas carries over to ML-DSA

The real proof is the fixture Succinct ships in **succinctlabs/sp1-contracts** at tag `v6.1.1`
(`d3629729c3216eb51bd4859d027a8eb729399fa4`), file `contracts/test/SP1VerifierGroth16V6.sol`. Our
`SP1Groth16GasTest` inherits that test contract, so the bytes are Succinct's own and their `test_VerifyProof_V6` runs
too. The same bytes are in `succinctlabs/sp1-project-template` `contracts/src/fixtures/groth16-fixture.json` at
`d1b0924587efd7f4b6c2797d6fdd8282da71d088`. That was checked byte for byte:

```
$ python - <<'EOF'   (compares the two files, counts calldata bytes)
identical to sp1-project-template groth16-fixture.json: True
proof len 356 zero/nonzero/calldata gas (EIP-2028, raw bytes only) (66, 290, 4904)
mldsa sig len 2420 (36, 2384, 38288)
mldsa pk len 1312 (3, 1309, 20956)
```

**It is a proof for Succinct's Fibonacci example program (n = 20), vkey `0x004a55ed…3090`. It is not an ML-DSA
proof.**

Why the gas still carries over: SP1 wraps every program's execution into the same fixed BN254 Groth16 circuit (the
"wrap" circuit of a given SP1 circuit version). The program only enters as public inputs:

- `programVKey`
- `sha256(publicValues)` truncated to 253 bits
- `exitCode`, `vkRoot` and `nonce`

The Solidity verifier always does the same work, whatever the program or input size:

- 5 ecMul + 5 ecAdd (one per public input);
- one 4-pair ecPairing;
- one sha256 over the public values: 96 bytes in both the Fibonacci case and ours;
- fixed calldata decoding.

The only thing that can change the gas is the length of the public values, through sha256's per-word cost and the
calldata copy, and both programs commit 96 bytes.

So ML-DSA's larger guest program changes proving time, not on-chain verification gas. One caveat: the ecMul cost
does not depend on the scalar, but the exact frame gas could still move by a few gas because of memory/calldata layout.

**Version caveat.** sp1-sdk 6.10.0 proves with circuit `v6.1.0` (crate file `sp1-prover-6.10.0/SP1_CIRCUIT_VERSION`),
so a real deployment uses `contracts/src/v6.1.0/SP1VerifierGroth16.sol`. No v6.1.0 fixture proof ships, so the gas
above is for v6.0.0. The two `SP1VerifierGroth16.sol` files differ only in `VERSION()`, `VERIFIER_HASH()`, `VK_ROOT()`
and the order of two checks. In the two `Groth16Verifier.sol` files, 44 changed lines are verifying-key `uint256 constant`
values. Reading `diff v6.0.0/Groth16Verifier.sol v6.1.0/Groth16Verifier.sol`, every other changed line is whitespace or
line-wrapping of identical expressions. So both versions run the same operations, but v6.1.0 gas is still
**not measured**.

### 1.4 Wrapper overhead (M8)

`test_gas_wrapperOverhead` makes two calls, with both accounts marked cold (`vm.cool`):

1. `AcceptAllSP1Verifier.verifyProof(vkey, publicValues, proof356)` called directly: 2,772 gas from the caller.
2. `LatchGroth16Verifier.verify(pk1312, digest32, "latch/v1", proof356)` → `AcceptAll`: 14,284 gas.

The difference, 11,512 gas, is what the wrapper itself costs:

- the ctx and length checks;
- `keccak256` over the 1,312-byte key;
- `abi.encode` of the public values;
- the extra cold CALL (2,600) and the calldata copy;
- `try/catch`.

```
$ forge test --mt test_gas_wrapperOverhead -vv
[PASS] test_gas_wrapperOverhead() (gas: 1247331)
Logs:
  AcceptAll.verifyProof direct (cold), gas: 2772
  LatchGroth16Verifier.verify -> AcceptAll (cold), gas: 14284
  wrapper overhead, gas: 11512
```

## 2. Not measured

| what | why not | how to measure |
|---|---|---|
| Gas on Robinhood Chain **mainnet** | research only; not deployed on mainnet | deploy the two contracts above on mainnet and run `onchain-gas.mjs` against them |
| Proving on a GPU or on the Succinct Prover Network | needs CUDA hardware, or an account and a funded key | `SP1_PROVER=cuda` / `SP1_PROVER=network` with the same script |
| Cycle-tracker span inside the guest | the `cycle-tracker-start/end` markers printed `None` with sp1-sdk 6.10.0; total instructions are reported instead (the verify is almost the whole program) | use the SDK's current cycle-tracker API |
| Proving with SP1's Keccak precompile (patched `sha3`) | not tried; fips204's SHAKE runs as plain RISC-V here (syscalls = 0) | add an SP1 `sha3` patch in `program/Cargo.toml` if one exists for the version, re-run `execute` |

**Hardware SP1 asks for** (docs.succinct.xyz/docs/sp1/getting-started/hardware-requirements, fetched 2026-12-14):

- Groth16 proofs: CPU "16+, more is better", RAM "16GB+", disk "10GB+".
- "The final wrapping step requires roughly 14GB of memory for Groth16 and 60GB for PLONK."
- GPU proving: "only supported on Linux x86_64", with CUDA compute capability >= 8.0 and "at least 24 GB VRAM"
  recommended.
- For non-trivial programs, Succinct "highly recommend[s] generating proofs on the Succinct Prover Network". That needs
  an account and a funded key, and was not used.

This machine (8 cores, 15.4 GB RAM, Windows) is below the Groth16 RAM guidance even on Linux.

## 3. Trade-offs (honest)

**Two extra trust surfaces**, compared with verifying ML-DSA directly in Solidity:

1. **The SP1 zkVM and its recursion/wrap circuits.** A soundness bug anywhere in SP1 (RISC-V constraints, recursion,
   the BN254 wrap circuit, or the verifier contract) would let someone "prove" an ML-DSA verification that never
   happened.
   - Succinct publishes audits in the SP1 repo `audits/`: `cantina.pdf`, `code4rena.pdf`, `hypercube-zellic.pdf`,
     `kalos.md`, `rkm0959.md`, `sp1-v4.md`, `veridise.pdf`, `zellic.pdf` (listed from github.com/succinctlabs/sp1 at
     `2a6e3f3`).
   - Which of these cover the v6.1.0 circuits was not checked.
   - Separately, the fips204 crate is a second ML-DSA implementation. A divergence between it and Latch's Solidity
     verifier or `@noble/post-quantum` would be a correctness risk. Here it agrees on all 16 + 15 vectors.
2. **The Groth16 trusted setup.** SP1's Groth16 parameters come from a circuit-specific (phase 2) ceremony.
   - `crates/prover/CIRCUITS.md` in the SP1 repo: "The groth16 pk and vk were generated with a trusted setup
     ceremony", coordinated with
     [succinctlabs/semaphore-gnark-11 @ 6d6ebc3](https://github.com/succinctlabs/semaphore-gnark-11/commit/6d6ebc3608e609ec879e9ba99abee6b6b97d937d),
     "This exact commit was used to generate v6.0.0 circuits."
   - The SP1 security-model page (docs.succinct.xyz/docs/sp1/security/security-model) lists the contributors (18
     names when fetched) and says the artifacts "were generated by Semaphore", originally developed by Worldcoin.
   - Phase 1 reuses a community powers-of-tau with "54 different contributions" (semaphore-gnark-11 README,
     `powersOfTau28_hez_final_24.ptau`).
   - Security rests on at least one phase-2 contributor having destroyed their randomness. If the phase-2 toxic
     waste is known, proofs can be forged.
   - **Open point:** the v6.1.0 Groth16 verifying key differs from v6.0.0's (different `ALPHA`/`BETA`/`DELTA`
     constants in `Groth16Verifier.sol`). We found no public statement of which ceremony produced the v6.1.0 keys,
     and that should be confirmed with Succinct before relying on it.
   - PLONK (the alternative) uses the universal Aztec Ignition setup instead (`trusted_setup.go`), with larger proofs
     and higher verify gas (not measured here).

**Latency and cost of proving.** Each signature needs a proof before the transaction can be sent. Groth16 wrapping
alone needs about 14 GB of RAM according to SP1's own docs, and proving time for ML-DSA is not measured (section 2).
This is fine for occasional high-value actions, like Latch's recovery and break-glass paths. It is awkward for
everyday signing on a phone.

**Liveness and centralisation.** Without local hardware, users depend on a prover (the Succinct network, or a
self-hosted one). A wallet that cannot get a proof cannot sign.

**Upgrade coupling.** Each SP1 circuit version has its own verifier and verifying key, and a guest-program change gives
a new `PROGRAM_VKEY`. The wrapper pins both immutably, so moving to a newer SP1 version means deploying a new wrapper
and pointing accounts at it. That is a governance action.

**Gas cap trade-off.** The 500k cap bounds the cost of a bad proof. If BN254 precompiles were ever repriced upward
past the cap, valid proofs would return `false`. That fails closed: nothing is wrongly accepted.

**Calldata.** The 356-byte proof replaces the 2,420-byte signature (D3). The 1,312-byte key is still sent because the
wrapper keeps the `IMLDSA44Verifier.verify` shape. A variant taking `keccak256(pk)` directly would also drop the key
and the 1,312-byte keccak, but it would not keep the same interface.

**Status:** research only, not audited, not deployed. `script/` has never been compiled. No ML-DSA proof exists yet.
