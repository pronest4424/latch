---
title: LatchAccount
description: The smart account that runs a batch of calls only with an ML-DSA-44 signature, with a daily ETH limit and optional guardian recovery.
group: Contracts
order: 2
---
`LatchAccount` holds funds and runs calls when, and only when, it sees a valid ML-DSA-44 (FIPS 204) signature over
the exact batch. Anyone may submit the transaction. The account adds two safety rails on top: a daily limit on
native ETH and an optional guardian who can replace a lost key after a delay.

Exact signatures live in `contracts/src/LatchAccount.sol` and `contracts/src/LatchAccountBase.sol`.

## Executing calls

```sol
struct Call { address target; uint256 value; bytes data; }

function execute(Call[] calldata calls, uint64 deadline, bytes calldata sig) external;
```

The account checks, in this order:

1. `block.timestamp <= deadline`, or it reverts with `Expired(deadline)`.
2. The signature verifies over the digest at the current nonce, or it reverts with `InvalidSignature()`.
3. It increments the nonce before any external call.
4. If the batch sends native ETH and a daily limit is set, the total must fit in what is left today, or it reverts
   with `DailyLimitExceeded(requested, remaining)`.
5. It runs the calls in order. If any call fails, everything reverts with `CallFailed(index, returnData)`.

It then emits `Executed(nonce, digest, calls, value)`.

The digest is:

```text
keccak256(abi.encode(
  keccak256("latch.account.v1"), block.chainid, address(account),
  nonce, deadline, keccak256(abi.encode(calls))
))
```

signed in FIPS 204 pure mode with context `latch/v1`. `executeDigest(calls, deadline)` returns it at the current
nonce, so a client can check its own computation against the chain.

## Daily limit

The limit caps the native ETH that `execute` can send per UTC day (`block.timestamp / 1 days`). It counts the `value`
field of the calls only. ERC-20 transfers, NFT transfers and approvals are not counted, so the limit does not protect
tokens.

| Function | Who | Effect |
|---|---|---|
| `setDailyLimit(newLimit)` | self-call | Lowering (or setting a limit when there was none) applies at once. Raising, or removing the limit by setting 0, is scheduled for `LIMIT_RAISE_DELAY` (1 day). Any call replaces a pending raise. |
| `applyDailyLimit()` | anyone | Applies a scheduled raise once its time has come |
| `cancelDailyLimit()` | self-call | Drops a scheduled raise |
| `remainingToday()` | view | ETH still allowed today; `type(uint256).max` when there is no limit |

A limit of 0 means unlimited. Events: `DailyLimitChanged`, `DailyLimitScheduled`, `DailyLimitCancelled`. Errors:
`NoPendingDailyLimit()`, `DailyLimitNotReady(eta)`.

## Key rotation

`rotateKey(bytes newPk)` replaces the ML-DSA-44 key. It is `onlySelf`, so it only runs inside a signed `execute`, and
it takes effect at once: there is no waiting period on rotation. The new key must be 1312 bytes
(`InvalidPublicKey()` otherwise). `KeyRotated(oldKeyHash, newKeyHash)` is emitted. Signatures made for the old key
stop working because they no longer verify, and the nonce has moved on anyway.

## Guardian recovery

A guardian is an ordinary address (a wallet, a Safe, another Latch account) that can propose a new key if yours is
lost. It cannot move funds.

- `setGuardian(guardian, recoveryDelay)` (self-call) sets or, with `address(0)`, removes the guardian. The delay must
  be between `MIN_RECOVERY_DELAY` (1 day) and `MAX_RECOVERY_DELAY` (90 days), or it reverts with
  `InvalidRecoveryDelay(delay)`. It also clears any pending recovery.
- `initiateRecovery(bytes newPk)` can only be called by the guardian (`OnlyGuardian()` otherwise). It records the new
  key and an eta of now plus the delay, and emits `RecoveryInitiated`.
- `cancelRecovery()` (self-call) is your veto. As long as you still have the key, a signed self-call stops it.
- `executeRecovery()` can be called by anyone once the eta has passed (`RecoveryNotReady(eta)` before). It installs
  the new key and increments the nonce, so signatures made before the recovery are dead.

See [Recovery and limits](/docs/recovery-and-limits) for how to choose the delay.

## ERC-1271

`isValidSignature(hash, sig)` returns `0x1626ba7e` when `sig` is an ML-DSA-44 signature over
`erc1271Digest(hash) = keccak256(abi.encode(keccak256("latch.erc1271.v1"), block.chainid, address(this), hash))`,
and `0xffffffff` otherwise. The account also accepts ERC-721 and ERC-1155 transfers and reports these interfaces
through `supportsInterface`.

## Views

| View | Returns |
|---|---|
| `latchKind()` | `keccak256("latch.account.v1")` |
| `nonce()`, `dailyLimit()`, `guardian()`, `recoveryDelay()` | Current values |
| `publicKey()`, `keyHash()` | The 1312-byte key and its keccak256 (the keyfile's `keyId`) |
| `accountState()` | nonce, daily limit, spent today, pending limit and its eta, guardian, recovery delay, pending recovery key hash and its eta, in one call |
| `mldsaVerifier()` | The verifier this account uses |

## Gotchas

- The relayer can choose when to submit a signed batch, up to the deadline. Keep deadlines short.
- A failing call reverts the whole batch, including the nonce increment.
- The account receives ETH through `receive()` and emits `Received(from, amount)`.

```embed gas
```
