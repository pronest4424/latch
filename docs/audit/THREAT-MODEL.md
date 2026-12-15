# Threat model

Scope: the contracts in `docs/audit/AUDIT-SCOPE.md`. Not audited. This document states what Latch assumes, who can
attack it and how, and what the contracts do and do not stop. Where a property is tested, the test is named.

## 1. What Latch protects

Authority over a contract or an account: who can move funds, change an owner, upgrade, pause. Latch moves that
authority from ECDSA keys (secp256k1, broken by a large enough quantum computer running Shor's algorithm) to
post-quantum signatures checked on-chain in Solidity: ML-DSA-44 (FIPS 204), and for hybrid accounts ML-DSA-44 and
SLH-DSA-SHA2-128s (FIPS 205) together.

It does not protect the chain itself, the bridge, ECDSA keys that stay elsewhere (relayer wallets, guardians, other
owners), token approvals made before a migration, or what a user chooses to sign.

## 2. Trust assumptions

| Assumption | If it fails |
|---|---|
| ML-DSA-44 is secure as standardised. | Accounts and controllers with an ML-DSA key can be taken over. Hybrid accounts still need SLH-DSA. |
| SLH-DSA-SHA2-128s is secure as standardised (it rests on hash functions only). | Hybrid accounts still need ML-DSA. |
| The Solidity verifiers implement the standards exactly. Tested against `@noble/post-quantum` and the applicable NIST ACVP sigVer vectors (29/29); not formally verified, not audited. | A verifier bug could accept a forged signature (worst case) or reject valid ones (funds stuck until recovery). |
| Robinhood Chain orders and includes transactions honestly and its EVM behaves like Ethereum's (paris opcodes, precompile 0x02 SHA-256, `block.timestamp`, `block.chainid`). | Censorship or a faulty EVM can delay or break any contract, Latch included. |
| `block.timestamp` is close to real time (sequencer-set on an L2). | Delays (timelock, recovery, limit raise) and the daily window shift by the sequencer's skew. |
| Users read the ten-word fingerprint of what they sign. | A valid signature over a harmful batch is valid. |
| Safe v1.3 / v1.4 calls `checkTransaction` before running a transaction, with the nonce already incremented. | The guard's digest would not match and every Safe transaction would fail (safe direction). |
| **ZK accounts only, while proofs are on:** SP1 is sound (RISC-V constraints, recursion, the BN254 Groth16 wrap circuit), the Groth16 setup of that circuit was not subverted, the pinned `SP1VerifierGroth16` is correct, and the Latch guest program plus its dependencies (fips204 0.5.1, the patched sha3) verify ML-DSA-44 exactly. | A forged proof authorises any operation of every ZK account that has proofs on. Mitigations: proofs are opt-in per account, the guardian can switch them off without the owner's key, the native daily limit still applies, and the signature path stays as the fallback. |

## 3. Attackers and what they can do

| Attacker | Has | Can | Cannot (and where it is tested) |
|---|---|---|---|
| External user | Nothing | Call any public function; run a queued controller op once it is ready; apply a scheduled limit raise; finish a due recovery. | Queue, cancel, execute an account batch, or change admin state without a signature (`Relayer.invariant`, unit tests). |
| Relayer | An ECDSA wallet that pays gas | Submit or refuse to submit a signed transaction; choose when. | Change calls, value, nonce or deadline (the signature covers them); replay a used signature (`Relayer.invariant`, `Nonce.invariant`). Refusing is censorship: anyone else can relay instead. |
| Guardian (accounts) | An address set by the account | Start a recovery that proposes a new key. | Install it before the recovery delay (1 to 90 days); stop the owner cancelling it. A guardian that is an ECDSA wallet is an ECDSA path to the account: it can always start a recovery, so the owner must watch for `RecoveryInitiated` (the watchtower does). |
| Main (hot) key holder of a controller | The controller's ML-DSA key | Queue any call from the controller; it runs after the delay (1 h to 30 days) and within 14 days. | Skip the delay; change the delay or the key without waiting the current delay (those are queued ops too). |
| Cold key holder (LatchControllerV2) | The break-glass ML-DSA key | Call `pause()` (selector `0x8456cb59`) on a contract with code, with no arguments and no value, once per signature. | Unpause, move funds, upgrade, change owners, queue or execute anything, change the controller (`BreakGlass.invariant`). A malicious cold key can pause a protocol repeatedly: a griefing risk that the main key ends by rotating or clearing the cold key, which waits the full delay. |
| Safe owner(s) with a LatchSafeGuard installed | Their ECDSA keys | Sign Safe transactions as usual. | Run any Safe transaction without a fresh ML-DSA-44 co-signature bound to that transaction, nonce and executor (`SafeGuard.invariant`). |
| Prover (Succinct network, a GPU box, CI) of a ZK account | The ML-DSA signature over one digest, which it must see to prove | Refuse or delay a proof; learn the operation before it is sent. | Change the operation or reuse the proof for another one (the proof is bound to key hash and digest, and the digest to nonce, chain and account). Refusing only costs gas: the owner sends the signature with `execute` instead. |
| Guardian of a ZK account | Its address | Additionally switch proofs off (`disableProofs`). | Switch proofs on, or authorise anything (`test/LatchZKAccount.t.sol`). |
| Someone who breaks ONE of the two hybrid keys | ML-DSA or SLH-DSA signing power | Nothing on their own. | Run a hybrid operation (`HybridBothVerify.invariant`). |
| Sequencer / L1 compromise | Control of ordering or the chain | Censor, reorder, possibly rewrite recent history. | Forge a post-quantum signature. Out of Latch's control; the watchtower waits 20 blocks before alerting and documents that it does not survive deep reorganisations. |
| Future quantum attacker | Shor's algorithm at scale | Derive any secp256k1 key whose public key is on-chain (any address that has sent a transaction). | Derive ML-DSA or SLH-DSA keys (to current knowledge). |

## 4. Key loss and freezes

| Situation | Effect | Way out |
|---|---|---|
| Account ML-DSA key lost | No new operations. | Guardian recovery after the recovery delay, if a guardian was set. Otherwise funds are stuck. |
| Controller main key lost | No new ops; queued ops still run once ready. | None inside the controller (by design there is no guardian). Use a hybrid or a recovery-capable owner above it if this matters. |
| Cold key lost | No break-glass. | The main key queues `setColdKey` with a new key. |
| LatchSafeGuard key lost | **The Safe is frozen**: removing or replacing the guard is itself a Safe transaction and needs the co-signature. Modules (if any) bypass guards in Safe v1.3/v1.4 and could still act. | None by design. Back up the guard keyfile offline in more than one place before `setGuard`. Stated on the guard's docs page and in the console. |
| Hybrid: one key lost | No operations (both are needed). | Guardian recovery replaces both keys. |

## 5. Timelock bypass boundaries

- Every `LatchController` admin action is `queue` (signed) → wait `delay` → `execute` (anyone) within `GRACE`
  (14 days). The delay is bounded `[1 hour, 30 days]`; changing it is itself delayed.
- The only bypass is `LatchControllerV2.breakGlassPause(target, coldSig)`: the controller calls exactly
  `target.call(abi.encodeWithSelector(0x8456cb59))` with zero value, after checking the cold-key signature over
  `keccak256(abi.encode(TAG_CONTROLLER, chainid, controller, breakGlassNonce, 3, target))`. The nonce advances only on
  success. It requires code at `target`. It cannot carry arguments or value. Unpausing is a normal queued op.
- Covered by `BreakGlass.invariant.t.sol` (no funds move, the vault's owner and implementation never change, the only
  selector the controller ever calls through this path is `pause()`, used signatures never pass again) and by
  `LatchControllerV2.t.sol` unit tests.

## 6. Known gaps, stated plainly

- **Daily limit covers native ETH only.** ERC-20 (and NFT) transfers made through `execute` are not limited. An
  attacker who forges an account signature could drain tokens at once; the limit only slows native ETH.
- **The daily limit is per UTC calendar day** (`block.timestamp / 1 days`), not a rolling 24-hour window. Around
  midnight UTC, two full limits can be spent seconds apart (`test_limitIsPerUtcDay_notRolling`). The invariant is
  stated per calendar day (`DailyLimit.invariant.t.sol`).
- Spending while the limit is 0 (unlimited) is not counted toward a limit set later the same day.
- Rotating a controller key does not cancel ops already queued under the old key; cancel them explicitly.
- An op id can never be queued twice; repeating a change needs a new salt.
- ERC-1271 signatures from a Latch account are only as safe as the dapp's own replay protection for the hash it
  asks the account to sign (the account binds chain id and its own address, not the dapp's context).
- Gas: a post-quantum verification costs millions of gas (2,466,646 for ML-DSA-44 with an expanded key; see
  `src/data/evidence.json`). Calls that verify must not be wrapped in contexts with small gas stipends.
- **ZK accounts:** a proof takes minutes to make (BENCHMARK.md in `research/zk-mldsa-groth16`), so `executeWithProof`
  suits operations that can wait; the deadline must leave room for proving. The proof verifier and the SP1 verifier
  are immutable: a newer SP1 version or a fixed guest means a new `LatchMLDSAProofVerifier`, a new factory and new
  accounts (funds move with a normal signed `execute`).
- The relayer, the guardian and the gas-paying wallet are ECDSA. They cannot authorise anything, but the guardian can
  start a recovery and the relayer can censor.

## 7. Post-quantum threat model

- **Harvest now, decrypt later (HNDL)** is about encrypted data recorded today and decrypted later. Latch does not
  encrypt anything on-chain; its concern is the signature version of the problem: any secp256k1 public key published
  today (every address that has sent a transaction) can be turned into its private key once a large enough quantum
  computer exists. Moving authority to ML-DSA / SLH-DSA before then is the defence. Authority left on an exposed ECDSA
  key stays exposed; the inspector marks such keys.
- **Mosca's inequality:** if the time the system must stay secure (X) plus the time a migration takes (Y) is longer
  than the time until a cryptographically relevant quantum computer exists (Z), that is X + Y > Z, the migration is
  already late. Latch does not rely on any estimate of Z; it aims to make Y short (factories, the migration plan, the
  controller) and to let X be long (keys whose security does not depend on discrete logs).
- **What resists what:**

| Piece | Classical attacker | Quantum attacker (Shor) | A break of lattices (ML-DSA) | A break of SPHINCS+-style hashes (SLH-DSA) |
|---|---|---|---|---|
| LatchAccount, LatchController, LatchSafeGuard co-signature | Resists | Resists | Falls | Unaffected |
| LatchHybridAccount | Resists | Resists | Resists (needs SLH-DSA too) | Resists (needs ML-DSA too) |
| Relayer / guardian / gas wallet (ECDSA) | Resists | Falls once its public key is on-chain | n/a | n/a |
| Robinhood Chain consensus, bridge, sequencer keys | Outside Latch | Outside Latch | n/a | n/a |

## 8. Where each property is tested

| Property | Tests |
|---|---|
| No action without a valid signature over the current digest | `test/invariants/Relayer.invariant.t.sol`, `test/LatchAccount.t.sol` |
| No replay across accounts, controllers, chains; nonces only go up | `test/invariants/Nonce.invariant.t.sol` |
| Break-glass can only pause | `test/invariants/BreakGlass.invariant.t.sol`, `test/LatchControllerV2.t.sol` |
| Safe guard cannot be skipped | `test/invariants/SafeGuard.invariant.t.sol`, `test/LatchSafeGuard.t.sol`, `test/SafeGuardFork.t.sol` (real Safe v1.4.1) |
| Daily limit per UTC day; raises wait 1 day | `test/invariants/DailyLimit.invariant.t.sol` |
| Hybrid needs both signatures | `test/invariants/HybridBothVerify.invariant.t.sol`, `test/LatchHybridAccount.t.sol` |
| ZK account: proof bound to key, digest, account and nonce; switch rules; signature fallback | `test/LatchZKAccount.t.sol` (mock SP1), `test/ZKProofFork.t.sol` (real SP1VerifierGroth16 v6.1.0 and real proofs on a testnet fork) |
| Verifiers match the standards | `test/MLDSA44Verifier.t.sol`, `test/SLHDSASha2128sVerifier.t.sol`, `test/ACVP.t.sol`, `test/E2E*.t.sol` |

The invariant tests use a mock verifier (a signature is a hash of the key, the digest and the context), so they test
the contracts' logic, not the cryptography; the real verifiers are tested separately with real signatures.
