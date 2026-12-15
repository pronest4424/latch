---
title: Contracts overview
description: The Solidity contracts behind Latch, how they fit together, how they are compiled and where they are deployed.
group: Contracts
order: 1
---
Latch is a small set of Solidity contracts. Two stateless verifiers check post-quantum signatures. Three kinds of
contract hold a post-quantum key and use those verifiers: a smart account, a hybrid smart account and a timelocked
admin controller. Three factories deploy them at addresses you can compute in advance.

The source lives in `contracts/src`. The protocol they implement is written down in `docs/spec.md`; if the code and
the spec ever disagree, the spec wins and the code is a bug. The contracts are not audited.

## The pieces

| Contract | File | What it does |
|---|---|---|
| `MLDSA44Verifier` | `contracts/src/verifiers/MLDSA44Verifier.sol` | Checks ML-DSA-44 signatures (NIST FIPS 204), pure mode with a context string |
| `SLHDSASha2128sVerifier` | `contracts/src/verifiers/SLHDSASha2128sVerifier.sol` | Checks SLH-DSA-SHA2-128s signatures (NIST FIPS 205), pure mode with a context string |
| `LatchAccount` | `contracts/src/LatchAccount.sol` | Smart account run by one ML-DSA-44 key |
| `LatchHybridAccount` | `contracts/src/LatchHybridAccount.sol` | Smart account that needs an ML-DSA-44 and an SLH-DSA signature over the same digest |
| `LatchAccountBase` | `contracts/src/LatchAccountBase.sol` | Shared account logic: nonce, deadline, batched calls, daily limit, guardian recovery, ERC-1271 helpers |
| `LatchController` | `contracts/src/LatchController.sol` | Timelocked admin controller: queue with a signature, wait, execute |
| `LatchMLDSAKey` | `contracts/src/LatchMLDSAKey.sol` | Stores one ML-DSA-44 public key and its expanded form for cheaper checks |
| `LatchAccountFactory`, `LatchHybridFactory`, `LatchControllerFactory` | `contracts/src/*Factory.sol` | Deploy ERC-1167 proxies with CREATE2, idempotently |
| `LatchZKAccount`, `LatchZKAccountFactory` | `contracts/src/LatchZKAccount*.sol` | A `LatchAccount` that also accepts an SP1 Groth16 proof of its ML-DSA-44 signature ([page](/docs/latch-zk-account)) |
| `LatchMLDSAProofVerifier` | `contracts/src/verifiers/LatchMLDSAProofVerifier.sol` | Checks that proof against a pinned SP1VerifierGroth16 v6.1.0 and the Latch guest's vkey |

## How they fit

```text
 you (browser or latchkit)                       any wallet (pays gas, no other power)
   signs a 32-byte digest  ------ signature ------>  sends execute / queue / cancel
                                                            |
                                                            v
                               LatchAccount / LatchHybridAccount / LatchController
                                  (ERC-1167 proxy, key stored with SSTORE2)
                                                            |
                                          verifyExpanded / verify (view calls)
                                                            v
                                   MLDSA44Verifier      SLHDSASha2128sVerifier
```

- The verifiers have no state and no owner. Every account and controller made by a factory points at the same pair,
  fixed in the factory's constructor.
- Each account or controller is an ERC-1167 minimal proxy in front of a locked implementation that the factory
  deployed once. The implementation's constructor marks it initialized, so nobody can take it over.
- When a key is set, the contract calls `expandKey` on the ML-DSA verifier once and writes the public key and the
  expanded key into one SSTORE2 code blob. Later checks call `verifyExpanded`, which skips the most expensive part of
  verification. See [Verifiers](/docs/verifiers).
- The relayer that submits a transaction only pays gas. What runs is decided by the post-quantum signature over the
  exact operation. See [Digests and fingerprints](/docs/digests-and-fingerprints).

## Shared rules

- Every Latch signature uses the context string `latch/v1` (ASCII, 8 bytes) and signs a 32-byte digest built with
  `keccak256(abi.encode(...))` and a domain tag. The tags are `keccak256("latch.account.v1")`,
  `keccak256("latch.controller.v1")` and `keccak256("latch.erc1271.v1")`.
- Each contract reports what it is through `latchKind()`: `keccak256("latch.account.v1")`,
  `keccak256("latch.hybrid.v1")` or `keccak256("latch.controller.v1")`. The status pages use this to tell a Latch
  contract from anything else.
- Admin changes on an account (key rotation, daily limit, guardian) are self-calls: a call with
  `target == address(this)` inside a signed `execute`. On a controller they are queued ops on the controller itself,
  so they wait the current delay like anything else.
- Nonces are sequential and start at 0. Every successful `execute`, `queue` or `cancel` uses one.

## Compiler settings

From `contracts/foundry.toml`:

| Setting | Value |
|---|---|
| Solidity | 0.8.28 |
| EVM version | `paris` (no PUSH0; the testnet rejected it when last checked) |
| Optimizer | on, 200 runs |
| via-IR | off |
| Metadata | `bytecode_hash = "none"`, `cbor_metadata = false` |
| Fuzz runs | 64 by default, 256 in the `ci` profile |

Build and test with Foundry from the `contracts` folder:

```bash
cd contracts
forge build
forge test
```

## Deployments

Addresses come from `src/contracts/deployments.json`, written by the deploy script. Nothing on this page is typed
by hand.

```embed contracts
```

## Gas

Measured figures come from the test runs that produce `src/data/evidence.json`.

```embed gas
```

## Read next

- [LatchAccount](/docs/latch-account) and [LatchHybridAccount](/docs/latch-hybrid-account)
- [LatchController](/docs/latch-controller)
- [Factories](/docs/factories) and [Verifiers](/docs/verifiers)
- [Limitations](/docs/limitations)
