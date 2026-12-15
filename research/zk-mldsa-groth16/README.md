# zk-mldsa-groth16: ML-DSA-44 checked in SP1, settled on-chain with Groth16

**Research track. Not audited.** Since 2026-12-15 the guest program here backs `LatchZKAccount` in `contracts/src/`
(testnet only; see the audit-scope addendum in `docs/audit/AUDIT-SCOPE.md`). The research wrapper
`contracts/src/LatchGroth16Verifier.sol` in this folder is not used by it. Latest numbers: section 00 of BENCHMARK.md.

The question this track answers: can an ML-DSA-44 signature be verified off-chain inside a zkVM (SP1) and
settled on-chain by checking one Groth16 proof, at a cost of about 250k to 300k gas (a target, not a claim)?
Latch's pure-Solidity verifier costs 2,466,646 execution gas for `verifyExpanded` (`src/data/evidence.json`).

Measured numbers, and the numbers that could not be measured here, are in [BENCHMARK.md](BENCHMARK.md).
The short version:

- The official SP1 Groth16 verifier used **221,635 gas** inside `verifyProof` on a real proof.
- That proof is Succinct's own fixture for their Fibonacci example program, not an ML-DSA proof. Groth16 verification
  cost does not depend on which program was proven (see BENCHMARK.md).
- The Latch wrapper adds **11,512 gas**.
- **No ML-DSA proof has been generated.** SP1 proving does not run on this Windows machine.

## Layout

| path | what | builds/runs here (Windows) |
|---|---|---|
| `lib/` | `latch-mldsa-zk`: the verification logic (`no_std`), the public-value encoding, and the native tests against Latch's fixtures | yes, `cargo test` |
| `bench/` | `bench`: native timing of ML-DSA-44 verify vs ecrecover. `pv-vectors`: writes `contracts/test/fixtures/public-values.json` | yes |
| `program/` | SP1 guest (`#![no_main]`, `sp1_zkvm::entrypoint!`): a thin shell around `lib/` | `cargo check` on the host passes. The real RISC-V build needs the SP1 toolchain (Linux/macOS) |
| `script/` | SP1 host: `execute` (cycle counts), `vkey`, `prove --system groth16` (writes a Foundry fixture) | **no**: `cargo check` fails inside sp1-sdk's `sp1-jit` (Unix-only `std::os::fd`, `libc::shm_open`), so our code was never type-checked or run |
| `contracts/` | separate Foundry project: `LatchGroth16Verifier.sol` and tests | yes, `forge test` |

## What the guest proves

Latch signs with FIPS 204 ML-DSA-44 using the external/pure interface. The message M is a 32-byte digest and the
context string is `"latch/v1"`. The guest reads `pk` (1,312 bytes), `digest` (32 bytes) and `sig` (2,420 bytes),
then runs `ML-DSA.Verify(pk, digest, sig, ctx = "latch/v1")` and commits 96 bytes of public values:

```
publicValues = abi.encode(bytes32 keccak256(pk), bytes32 digest, bool valid)
  [0..32)   keccak256(pk)   Ethereum Keccak-256 (Solidity keccak256), not SHA3-256
  [32..64)  digest          as-is
  [64..96)  valid           31 zero bytes, then 0x01 / 0x00
```

The context string is not part of the public values. It is a constant inside the guest, so the program vkey binds it.
`LatchGroth16Verifier` accepts only ctx == "latch/v1", so the two cannot drift apart.

The Rust (`PublicValues::abi_encode`) and Solidity (`expectedPublicValues`) encodings are checked against each
other byte for byte: `pv-vectors` writes them from Latch's real fixtures, and the Foundry test
`test_expectedPublicValuesMatchRustGuestEncoding` reads them back.

**ML-DSA crate:** [`fips204`](https://crates.io/crates/fips204) 0.5.1 (integritychain), with
`default-features = false, features = ["ml-dsa-44"]`. Reasons:

- Its `Verifier::verify(message, sig, ctx)` is exactly FIPS 204 Algorithm 3 with a context string, so it maps 1:1 onto
  Latch's `verify(pk, message, ctx, sig)`.
- It is `no_std`, and the verify path needs no RNG and no allocator, which suits the guest.
- It passes all 16 Latch fixtures and all 15 NIST ACVP vectors here.

RustCrypto's `ml-dsa` (0.1.3 on crates.io) was not evaluated, because `fips204` fit.

## On-chain wrapper: `contracts/src/LatchGroth16Verifier.sol`

`verify(bytes pk, bytes message, bytes ctx, bytes sig) returns (bool)` has the same ABI and selector as Latch's
`IMLDSA44Verifier.verify` (checked in a test). Here `sig` carries the SP1 Groth16 proof (`proof.bytes()`, 356 bytes)
instead of the 2,420-byte signature. The function:

1. returns false unless ctx == "latch/v1", `message.length == 32` and `pk.length == 1312`;
2. recomputes `abi.encode(keccak256(pk), bytes32(message), true)`. Because `valid` is always `true` here, a proof of a
   failed verification never matches;
3. calls `ISP1Verifier.verifyProof(PROGRAM_VKEY, publicValues, sig)` with `PROGRAM_VKEY` immutable, inside
   `try/catch`, and with a **500,000 gas cap**. Any failure returns `false`; nothing reverts.

The gas cap is there because of something the tests found. A proof with an off-curve point makes the BN254 pairing
precompile fail, and a failing precompile consumes all gas forwarded to it. SP1's verifier forwards `gas()`, so one
bad proof burned 9,720,307 of 10,000,000 gas in `test_realFixtureProof_tamperedProofReverts`. With the cap, the same
failure through the wrapper cost 549,093 gas in total (`test_realV610Verifier_offCurveProofIsBoundedAndFalse`).

It is not a full `IMLDSA44Verifier`. `verifyExpanded` and `expandKey` have no meaning when a proof replaces the
lattice arithmetic.

Point `SP1_VERIFIER` at a specific `SP1VerifierGroth16` deployment of the circuit version that proved the program.
sp1-sdk 6.10.0 proves with circuit **v6.1.0**. Do not point it at the `SP1VerifierGateway`, whose owner can add and
freeze routes.

## Run it

Native (Windows, Linux or macOS), from this folder:

```bash
cargo test -p latch-mldsa-zk                                   # 8 tests against Latch's real fixtures
cargo run --release -p latch-mldsa-zk-bench --bin bench        # timing (see BENCHMARK.md for method)
cargo run --release -p latch-mldsa-zk-bench --bin pv-vectors   # regenerate contracts/test/fixtures/public-values.json

cd contracts
bash script/fetch-deps.sh     # plain clones at pinned commits into lib/ (gitignored, not submodules)
forge test -vv                # add --gas-report for the gas table
```

Pinned dependencies (fetched by `contracts/script/fetch-deps.sh`, which fails if a commit differs):

- `succinctlabs/sp1-contracts` tag `v6.1.1` = `d3629729c3216eb51bd4859d027a8eb729399fa4`
- `foundry-rs/forge-std` tag `v1.17.0` = `f3dae6e6ee381f25eb6a246f7da9b85c91a68219`

Rust crates are pinned by `Cargo.lock` (this folder's workspace) and `program/Cargo.lock`:
fips204 0.5.1, sha3 0.10.9, k256 0.13.4, secp256k1 0.31.1 (secp256k1-sys 0.11.0), sp1-zkvm 6.10.0.

### SP1 proving (Linux only; done on GitHub Actions, see BENCHMARK.md section 0)

The SP1 toolchain, `cargo prove` and the sp1-sdk prover do not support Windows. The Groth16 wrap step runs either
the `ghcr.io/succinctlabs/sp1-gnark:v6.1.0` Docker image (sp1-sdk default) or native gnark through Go
(`--features native-gnark`). This machine has no WSL or Docker, and installing them was out of scope. On an
x86_64 Linux machine with at least 16 GB RAM:

```bash
curl -L https://sp1up.succinct.xyz | bash && sp1up      # official SP1 installer (installs cargo prove + succinct toolchain)
cd research/zk-mldsa-groth16/script
cargo run --release -- execute                         # cycle counts for every Latch-shaped fixture + a tampered sig
cargo run --release -- vkey                            # PROGRAM_VKEY for LatchGroth16Verifier
cargo run --release -- prove --system groth16          # needs Docker running (or: --features native-gnark, with Go)
cd ../contracts && forge test -vv --mt realLatch       # measures the real ML-DSA proof end to end (skipped until then)
```

`prove --system groth16` writes `contracts/test/fixtures/latch-mldsa44-groth16-fixture.json`. Once that file exists,
`LatchRealProof.t.sol` stops skipping and logs the real gas.

`script/` follows the shapes of sp1-sdk 6.10.0's blocking API: `ProverClient::from_env()`,
`execute(..).run()`, `prove(..).groth16().run()`, `SP1Stdin::write_vec`, `proof.bytes()`,
`vk.bytes32()`. These were read from the crate source and from `succinctlabs/sp1-project-template` at
`d1b0924587efd7f4b6c2797d6fdd8282da71d088`. The script builds and runs on Linux: GitHub Actions run 49345956436 produced the Groth16 proof in `contracts/test/fixtures/`. Trigger it with the `zk-mldsa-proof` workflow (stage `execute`, `core` or `groth16`).

The template ships a `rust-toolchain` file (stable + `llvm-tools` + `rustc-dev`). It is deliberately not copied
here: running `cargo` in a folder with that file makes rustup update the machine's `stable` toolchain.

## Not in scope / known limits

- No ML-DSA proof, so there are no cycle counts, proving times or ML-DSA proof gas. See BENCHMARK.md for the exact
  commands.
- Two extra trust surfaces (the SP1 circuits and the Groth16 trusted setup), and proving latency. See BENCHMARK.md.
- `script/` is unverified code.
