# Latch contracts

Post-quantum smart accounts and a timelocked admin controller for Robinhood Chain (EVM L2, mainnet 4663,
testnet 46630). Signatures are NIST **ML-DSA-44** (FIPS 204) and, for the hybrid account, also
**SLH-DSA-SHA2-128s** (FIPS 205), both in pure mode with the context string `latch/v1`. The on-chain verifiers are
full FIPS implementations: a signature made by `@noble/post-quantum` verifies byte for byte. The protocol (digests,
contexts, interfaces) is defined in [`../docs/spec.md`](../docs/spec.md).

> **Not audited.** This is new, hand-written cryptographic code (Keccak/SHAKE in Yul, NTT, FIPS 205 hash trees).
> Do not hold significant value with it until it has had an independent review.

## Layout

```
src/
  verifiers/MLDSA44Verifier.sol          FIPS 204 ML-DSA-44 verify (+ expandKey / verifyExpanded), Keccak/SHAKE in Yul
  verifiers/SLHDSASha2128sVerifier.sol   FIPS 205 SLH-DSA-SHA2-128s verify (SHA-256 precompile 0x02)
  LatchMLDSAKey.sol                      key holder: pk || expanded key in one SSTORE2 blob
  LatchAccountBase.sol                   execute / nonce / deadline / ERC-1271 / daily limit / guardian recovery
  LatchAccount.sol                       ML-DSA account
  LatchHybridAccount.sol                 ML-DSA AND SLH-DSA account
  LatchController.sol                    timelocked admin controller (queue / execute / cancel)
  LatchControllerV2.sol                  v1 + cold key break-glass pause (only pause(), no timelock)
  LatchSafeGuard.sol                     Safe v1.3/v1.4 guard: ML-DSA-44 co-signature on every Safe tx; one per Safe
  LatchBatchVerifier.sol                 several ML-DSA / hybrid signatures in one call, stops at the first bad one
  LatchZKAccount.sol, LatchZKAccountFactory.sol
                                         LatchAccount + executeWithProof (SP1 Groth16 proof of the ML-DSA signature)
  verifiers/LatchMLDSAProofVerifier.sol  checks that proof against a pinned SP1VerifierGroth16 v6.1.0 and the guest vkey
  LatchAccountFactory.sol, LatchHybridFactory.sol, LatchControllerFactory.sol, LatchControllerV2Factory.sol
                                         CREATE2 + ERC-1167 proxies
  interfaces/IVerifiers.sol, interfaces/ISafe.sol, utils/SSTORE2.sol, utils/MinimalProxy.sol
script/Deploy.s.sol                      deploys both verifiers + 3 factories, writes deployments/<chainid>.json
script/DeployV2.s.sol                    adds LatchBatchVerifier + LatchControllerV2Factory, writes <chainid>-v2.json
script/DeployZK.s.sol                    adds LatchMLDSAProofVerifier + LatchZKAccountFactory, writes <chainid>-zk.json
script/E2EZK.s.sol                       ZK account end-to-end run (proof path vs signature path)
test/                                    forge tests (see below); test/fixtures/gen.mjs makes the noble fixtures
tools/gen-mldsa-tables.mjs               regenerates the unrolled Keccak rounds, round constants and zeta table
```

## Build and test

```bash
export PATH="$HOME/.foundry/bin:$PATH"     # Foundry 1.8.x
cd contracts
forge build --sizes
forge test                                 # 138 tests (the Safe fork test is skipped without LATCH_TESTNET_RPC)
forge test --mc ACVP -vv                   # NIST ACVP sigVer vectors (fixtures from scripts/acvp-fetch.mjs)
LATCH_TESTNET_RPC=https://rpc.testnet.chain.robinhood.com forge test --mc SafeGuardFork -vv   # real Safe v1.4.1
forge test --mc GasBench -vv               # prints the gas table below
node test/fixtures/gen.mjs                 # (optional) regenerate fixtures; deterministic, needs repo-root node_modules
```

`forge-std` is vendored in `lib/forge-std` (no git submodule). Compiler: solc 0.8.28, `evm_version = "paris"`
(no PUSH0), optimizer 200 runs, no via-IR.

Deploy (signer from the forge CLI; nothing secret is read or written by the script):

```bash
forge script script/Deploy.s.sol --rpc-url $RH_TESTNET_RPC --broadcast --account <keystore-name>
```

## Tests

| Suite | What it covers |
|---|---|
| `MLDSA44Verifier.t.sol` | all 19 noble vectors (4 keys + a many-hints vector; contexts: `latch/v1`, empty, 1 byte, 255 bytes; messages 0..200 bytes) through `verify` and `verifyExpanded`; rejects flipped c~, z, changed/dropped hints, wrong message / context / pk, wrong lengths, z out of range (u = 0, 78, 262066, 262143; checked to be an early reject by gas), too many hints, decreasing counters, equal or swapped indices, non-zero hint padding; fuzzed bit flips of signature and message |
| `SLHDSASha2128sVerifier.t.sol` | 3 noble vectors (incl. empty context and a 77-byte context); flips in R, FORS keys and auth paths, every hypertree region, wrong message / context / PK.seed / PK.root / key, lengths; fuzzed bit flips |
| `LatchAccount.t.sol` | execute happy path, replay, deadline (inclusive), chain binding, account binding, relayer cannot alter target/value/data/extra calls/deadline, failing call reverts all, nonce bumped before calls (re-entrancy), self-call-only rotation, ERC-1271, daily limit (enforce, reset per UTC day, lower now / raise after 1 day / cancel / unlimited), guardian recovery (initiate, delay, execute by anyone, veto, setGuardian clears, disabled, bounds) |
| `LatchHybridAccount.t.sol` | fails if either signature is bad or over another digest; ERC-1271; rotateKeys; recovery replaces both keys; daily limit |
| `LatchController.t.sol` | queue/execute as Ownable owner, eta, GRACE boundary, cancel (and QUEUE sig cannot cancel), signature binding (key, nonce, chain, data), duplicate op, setDelay / rotateKey only via queued self-op, delay bounds, value transfer, revert propagation |
| `Factories.t.sol` | predict == deployed == CREATE2 formula, idempotent create, `isDeployed`, salt bound to key + guardian + delay + limit (front-running gives another address), counterfactual funding |
| `E2E.t.sol` | real verifiers + noble signatures over **viem-computed digests** (`encodeAbiParameters` + `keccak256` in `gen.mjs`): digest equality viem == contract view == Solidity reference; account execute -> rotateKey -> execute with new key; tampering; wrong chain; ERC-1271; hybrid execute + ERC-1271; controller queue / queue / cancel / queue(setDelay) / execute |

Malformed input to a verifier (wrong pk/sig length, context > 255 bytes, malformed hint encoding, z out of range)
returns `false`; the verifiers never revert on input. `MLDSA44Verifier.expandKey` reverts
`InvalidPublicKeyLength()` on a pk that is not 1312 bytes. `LatchHybridAccount.isValidSignature` reverts on a
`sig` that is not a valid `abi.encode(bytes, bytes)`.

## Gas

Execution gas (from `GasBench`, `gasleft()` deltas, solc 0.8.28 / paris / 200 runs). Add the 21,000 base cost and
calldata to get a transaction's gas: an ML-DSA signature is 2,420 bytes, an SLH-DSA signature 7,856 bytes.

| Operation | Gas |
|---|---:|
| ML-DSA-44 `verify` (from the 1312-byte pk) | 9,326,301 |
| ML-DSA-44 `verifyExpanded` (used by accounts / controller) | 2,466,646 |
| ML-DSA-44 `expandKey` | 7,252,963 |
| SLH-DSA-SHA2-128s `verify` | 1,031,920 |
| `LatchAccount.execute` (1 ETH transfer + 1 contract call) | 2,669,558 |
| `LatchAccount.isValidSignature` | 2,493,633 |
| `LatchHybridAccount.execute` (1 transfer, both signatures) | 3,739,481 |
| `LatchController.queue` | 2,603,281 |
| `LatchController.cancel` | 2,567,624 |
| `LatchController.execute` (Ownable `setValue`) | 63,756 |
| `LatchAccountFactory.create` (incl. expandKey + 16.7 KB SSTORE2 blob) | 10,922,053 |
| `LatchHybridFactory.create` | 10,946,801 |
| `LatchControllerFactory.create` | 10,915,099 |

Deployment (receipts of `script/Deploy.s.sol` on a local anvil, total gas incl. intrinsic and calldata; each
factory deploys its implementation in its constructor):

| Contract | Deploy gas |
|---|---:|
| MLDSA44Verifier | 1,883,319 |
| SLHDSASha2128sVerifier | 384,657 |
| LatchAccountFactory (+ LatchAccount implementation) | 2,331,825 |
| LatchHybridFactory (+ LatchHybridAccount implementation) | 2,574,115 |
| LatchControllerFactory (+ LatchController implementation) | 1,698,609 |

Where the ML-DSA gas goes (verifyExpanded): 9 Keccak-f[1600] permutations at ~61k each (mu, SampleInBall, the
final c~' hash), 9 NTTs at ~116k (4 x z, c, 4 inverse), z decoding ~170k, row accumulation and UseHint ~350k.
The plain `verify` adds ExpandA (~80 permutations), H(pk) (10 permutations) and 4 NTTs of t1. That is why the
accounts store the expanded key: creation costs ~11M once, every signature check is ~3.8x cheaper.

## Contract sizes (`forge build --sizes`)

All runtime sizes are under the 24,576-byte limit.

| Contract | Runtime (B) | Initcode (B) |
|---|---:|---:|
| MLDSA44Verifier | 8,497 | 8,528 |
| SLHDSASha2128sVerifier | 1,536 | 1,567 |
| LatchAccount | 8,625 | 8,791 |
| LatchHybridAccount | 9,627 | 9,850 |
| LatchController | 5,827 | 5,993 |
| LatchAccountFactory | 1,646 | 10,691 |
| LatchHybridFactory | 1,758 | 11,923 |
| LatchControllerFactory | 1,516 | 7,763 |

Per-key data blob (SSTORE2): 1 + 1,312 + 15,424 = 16,737 bytes.

## Design notes

- **Accounts are ERC-1167 proxies** of a locked implementation (`initialize` once, called by the factory in the
  deploying transaction). The CREATE2 salt is `keccak256(abi.encode(keccak256(pk), <every setup param>, salt))`,
  so a predicted address can only ever hold that key and that setup; `create` is idempotent.
- **Key storage**: `pk || expandKey(pk)` is written once as contract code (SSTORE2, own implementation).
  `expandKey` runs on-chain, so the account never trusts an off-chain expanded key. `publicKey()` reads the first
  1312 bytes.
- **Replay / ordering**: sequential nonce, bumped before any external call; deadline checked
  (`block.timestamp <= deadline`). The digest binds chain id and account address.
- **Daily limit** counts only native ETH `value` of the calls (ERC-20 transfers are not counted).
- **Controller** statuses from `getOp`: 0 unset, 1 queued, 2 done, 3 cancelled. A queued op is executable when
  `eta <= now < eta + GRACE`; past that it stays "queued" but can never run (queue it again with a new salt).
  Rotating the controller key does not cancel ops that are already queued.

## Known limitations

- Not audited; the verifiers are hand-written from FIPS 204 / FIPS 205 and cross-checked against
  `@noble/post-quantum` (19 ML-DSA and 3 SLH-DSA vectors plus tamper / fuzz tests) and against the NIST ACVP sigVer
  vectors for the external interface in pure mode (15 ML-DSA-44 and 14 SLH-DSA-SHA2-128s cases, `test/ACVP.t.sol`).
  The internal-interface, pre-hash and external-mu ACVP groups do not apply and are not run.
- Not constant-time (irrelevant for verification of public data, noted for completeness).
- Gas: ~2.5M per ML-DSA check and ~11M per account creation are fine on an L2 but expensive on L1.
  Plain `verify` (~9.3M) exists for one-off checks; Keccak in the EVM dominates it.
- The daily limit does not cover ERC-20 / NFT transfers or approvals.
- `executeRecovery` must be paid by someone (~11M gas, it expands the new key).
- `LatchHybridAccount.isValidSignature` reverts (instead of returning 0xffffffff) on a malformed outer encoding.
