---
title: LatchHybridAccount
description: The smart account that needs both an ML-DSA-44 and an SLH-DSA-SHA2-128s signature over the same digest.
group: Contracts
order: 3
---
`LatchHybridAccount` works like [LatchAccount](/docs/latch-account) but every operation needs two signatures over
the same digest: one ML-DSA-44 (FIPS 204, lattice based) and one SLH-DSA-SHA2-128s (FIPS 205, hash based). An
attacker has to break both families, or steal both keys, to move anything.

It shares the nonce, deadline, daily limit, guardian recovery and ERC-1271 digest with `LatchAccount` through
`LatchAccountBase`. Exact signatures live in `contracts/src/LatchHybridAccount.sol`.

## Why two schemes

ML-DSA is fast to check and has moderate key and signature sizes, but it rests on lattice problems that are younger
than hash functions. SLH-DSA only assumes that SHA-256 behaves like a good hash function, at the price of 7856-byte
signatures and more gas. Requiring both means a future break of one family does not hand over the account. See
[Hybrid accounts](/docs/hybrid-accounts) for when this is worth the cost.

## Executing calls

```sol
function execute(
    Call[] calldata calls,
    uint64 deadline,
    bytes calldata mldsaSig,
    bytes calldata slhSig
) external;
```

The digest is the same as on `LatchAccount` (tag `latch.account.v1`, chain id, account, nonce, deadline, hash of the
calls). The account checks the ML-DSA signature first, then the SLH-DSA one, both with context `latch/v1`. If
either fails it reverts with `InvalidSignature()`. The deadline, daily limit and call rules are the ones described
on the [LatchAccount](/docs/latch-account) page.

## Keys

| Function | Who | Effect |
|---|---|---|
| `rotateKeys(bytes newMldsaPk, bytes32 newSlhPk)` | self-call | Replaces both keys at once, immediately |
| `initiateRecovery(bytes newMldsaPk, bytes32 newSlhPk)` | guardian | Proposes both new keys; they install after the recovery delay |
| `cancelRecovery()` | self-call | Vetoes a pending recovery |
| `executeRecovery()` | anyone | Installs the proposed keys after the delay and increments the nonce |
| `slhPublicKey()` | view | The 32-byte SLH-DSA public key (`PK.seed || PK.root`) |
| `pendingRecoverySlhPublicKey()` | view | The SLH-DSA key a pending recovery would install, or zero |

The ML-DSA key must be 1312 bytes (`InvalidPublicKey()`), and the SLH-DSA key must not be zero
(`InvalidSlhPublicKey()`). Changing the SLH-DSA key emits `SlhKeyRotated(oldSlhPk, newSlhPk)`; the ML-DSA key
emits `KeyRotated` as usual.

There is no way to rotate only one of the two keys: `rotateKeys` always sets both. Pass the current value for the
one you want to keep.

## ERC-1271

`isValidSignature(hash, sig)` expects `sig = abi.encode(bytes mldsaSig, bytes slhSig)`, both over
`erc1271Digest(hash)`. A `sig` that is not a valid ABI encoding of two byte strings makes the call revert rather than
return `0xffffffff`; integrators that call it with arbitrary bytes should be ready for that.

## Views

`latchKind()` returns `keccak256("latch.hybrid.v1")`. `accountState()`, `nonce()`, `dailyLimit()`,
`remainingToday()`, `guardian()`, `recoveryDelay()`, `publicKey()` and `keyHash()` work as on `LatchAccount`.
`slhVerifier()` returns the SLH-DSA verifier the account uses.

## Costs

An SLH-DSA-SHA2-128s signature is 7856 bytes, so hybrid transactions carry about 10 KB of signatures and cost more
calldata and verification gas than single-key ones. Measured figures:

```embed gas
```

## Signing off-chain

The SDK and `latchkit` sign each digest twice, once per key, with the same context. The calldata helper for the
hybrid account is `encodeHybridExecute(calls, deadline, mldsaSig, slhSig)` in `src/lib/latch/abi.ts`, or
`latchkit calldata hybrid`. See [latchkit](/docs/latchkit).
