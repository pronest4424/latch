---
title: Glossary
description: Plain definitions of the terms used across the Latch site, contracts, CLI and docs.
group: Project
order: 4
---
Terms in alphabetical order. Links point to the page that explains each one in depth.

## A to F

**Account state.** The `accountState()` view on a Latch account. One call returns the nonce, daily limit, ETH spent today, any pending limit raise and its eta, the guardian, the recovery delay, and any pending recovery with its eta.

**Action.** In a controller digest, the number that says what is being signed: 1 to queue an op, 2 to cancel one.

**Context string.** Extra bytes mixed into a FIPS 204 or FIPS 205 signature so it cannot be reused for another purpose. Every Latch signature uses the ASCII string `latch/v1`.

**Controller.** `LatchController`, a contract that holds admin power over other contracts and makes every change wait in public. See [controllers](/docs/controllers).

**Daily limit.** The most native ETH a Latch account's `execute` can send in one UTC day. Zero means no limit. See [recovery and limits](/docs/recovery-and-limits).

**Deadline.** A unix time in seconds, signed as part of the account digest. After it passes, the transaction reverts with `Expired`.

**Delay.** The time a controller op must wait between being queued and being executed: 1 hour to 30 days.

**Digest.** The 32-byte keccak256 hash that a Latch key signs. It binds the chain id, the contract address, the nonce and the exact operation. See [digests and fingerprints](/docs/digests-and-fingerprints).

**ECDSA.** The elliptic-curve signature scheme behind ordinary Ethereum wallets (secp256k1). Shor's algorithm on a large quantum computer could recover its private keys from public keys.

**ERC-1271.** A standard that lets a contract say whether a signature is valid on its behalf. Latch accounts return the magic value `0x1626ba7e` when the post-quantum signature verifies.

**Eta.** The earliest time something can happen: a queued controller op, a scheduled limit raise, or a pending recovery.

**Expanded key.** A precomputed form of an ML-DSA-44 public key that makes each verification cheaper. Latch computes it on-chain when a key is set and stores it with the key.

**Exposed key.** An ECDSA key whose public key is already on-chain because the address has sent a transaction.

**Factory.** A contract that deploys Latch accounts or controllers at addresses you can predict in advance. See [factories](/docs/factories).

**Fingerprint.** Ten BIP-39 words taken from the first 110 bits of a digest, used to check that two screens show the same operation before signing.

## G to N

**Grace window.** The 14 days after a controller op's eta during which anyone can execute it. After that it expires.

**Guardian.** An address that can propose a new key for an account. The new key waits the recovery delay, and the owner can veto it.

**Hybrid account.** `LatchHybridAccount`, which needs both an ML-DSA-44 and an SLH-DSA-SHA2-128s signature over the same digest. See [hybrid accounts](/docs/hybrid-accounts).

**Inspector.** The console tool that follows who can change a contract down to the keys at the bottom. See [inspector](/docs/inspector).

**Key id.** keccak256 of a public key. Keyfiles store it as `keyId`; contracts expose it as `keyHash()`.

**Keyfile.** A `latchkey/v1` JSON file holding a public key and an encrypted seed. See [keyfile format](/docs/keyfile-format).

**latchKind.** A view on every Latch account and controller that returns keccak256 of `latch.account.v1`, `latch.hybrid.v1` or `latch.controller.v1`, so tools can tell what they are looking at.

**ML-DSA-44.** The module-lattice signature scheme from NIST FIPS 204, parameter set 44. Public keys are 1,312 bytes and signatures 2,420 bytes.

**Nonce.** A counter that every signed operation uses once. Accounts consume it on `execute` (and recovery advances it); controllers consume it on queue and cancel.

## O to Z

**Op id.** keccak256 of a controller op's target, value, calldata hash and salt. It names the op in events and in `getOp`.

**Pure mode.** The FIPS 204 and FIPS 205 mode that signs the message directly (with a context string) rather than a pre-hash of it.

**Recovery delay.** How long a guardian's proposed key waits before anyone can install it: 1 to 90 days.

**Relayer.** Any wallet that submits a signed Latch transaction and pays its gas. It has no other power.

**Salt.** 32 bytes you choose to get a different address from a factory, or a different op id from a controller.

**Self-call.** A call from an account or controller to itself. Admin changes such as key rotation only work this way, so they need a signature.

**SLH-DSA-SHA2-128s.** The stateless hash-based signature scheme from NIST FIPS 205, small-signature parameter set at category 1. Public keys are 32 bytes and signatures 7,856 bytes.

**SSTORE2.** A pattern that stores data as contract bytecode, which is cheaper to read than storage. Latch keeps public keys this way.

**Verifier.** A stateless contract that checks one signature scheme. Accounts and controllers call it. See [verifiers](/docs/verifiers).

**Workspace.** A saved project in the console that tracks one contract through inspection and migration. See [workspaces](/docs/workspaces).
