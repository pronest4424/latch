---
title: Troubleshooting
description: What each Latch contract error, CLI message and API status means, and what to do about it.
group: Project
order: 5
---
Most failures come from a stale nonce, an expired deadline, a key mismatch or a timelock that has not run out yet. The console simulates every transaction before your wallet sends it, so you usually see the error name before paying gas. Find it below.

## Account errors

These come from `LatchAccount` and `LatchHybridAccount`.

| Error | What it means | What to do |
|---|---|---|
| `InvalidSignature()` | The signature does not verify over the digest the contract computed. | Rebuild the digest with the current nonce from `accountState()`, the right chain id and account address, and the exact calls. Check that you signed with the key the account holds now (compare `keyHash()` with your keyfile's `keyId`). On a hybrid account, both signatures must be over the same digest. |
| `Expired(deadline)` | The block time is past the deadline you signed. | Sign again with a later deadline. `latchkit digest account --deadline +1h` sets one relative to now. |
| `DailyLimitExceeded(requested, remaining)` | The batch sends more native ETH than is left for this UTC day. | Wait for the next UTC day, split the payment, or lower the amount. Raising the limit takes one day. |
| `CallFailed(index, returnData)` | Call number `index` in the batch reverted, so the whole batch reverted. | Decode `returnData` with the target's ABI. Common causes: not enough balance or allowance, wrong calldata. |
| `OnlySelf()` | An admin function was called directly. | Put it in a batch whose target is the account itself and sign that batch. |
| `NoPendingDailyLimit()` | `applyDailyLimit` or `cancelDailyLimit` ran with no raise scheduled. | Check `accountState()`; the raise may already have been applied or replaced. |
| `DailyLimitNotReady(eta)` | The one-day wait for a raise has not passed. | Try `applyDailyLimit` after `eta`. |
| `OnlyGuardian()` | Someone other than the guardian tried to start a recovery, or no guardian is set. | Send `initiateRecovery` from the guardian address. |
| `InvalidRecoveryDelay(delay)` | The recovery delay is outside 1 to 90 days. | Pick a delay in range, in seconds. |
| `NoPendingRecovery()` | No recovery is waiting to be executed or cancelled. | Check `accountState()`. |
| `RecoveryNotReady(eta)` | The recovery delay has not passed. | Call `executeRecovery` after `eta`. |
| `InvalidPublicKey()` | An ML-DSA-44 public key is not 1,312 bytes. | Use the `publicKey` from your keyfile, in full. |
| `InvalidSlhPublicKey()` | The SLH-DSA public key is zero. | Use the 32-byte public key from the SLH-DSA keyfile. |
| `AlreadyInitialized()` | Setup ran twice. | Nothing to do; factories initialize in the deploying transaction. |

## Controller errors

| Error | What it means | What to do |
|---|---|---|
| `InvalidSignature()` | The signature does not match `opDigest(action, opId)` at the current nonce. | Read the nonce again; any queue or cancel since you signed moves it. Check that you signed for queue (1) or cancel (2) as intended. |
| `OpAlreadyExists(opId)` | This exact target, value, data and salt was queued before, even if it later ran or was cancelled. | Use a new salt (`latchkit random-salt`). |
| `OpNotQueued(opId)` | The op is not waiting: never queued, already executed, or cancelled. | Check `getOp(opId)`: status 1 queued, 2 done, 3 cancelled. Execute with exactly the queued target, value, data and salt. |
| `OpNotReady(opId, eta)` | The delay has not passed. | Execute after `eta`. |
| `OpExpired(opId, deadline)` | The 14-day grace window after `eta` has passed. | Queue it again with a new salt. It waits the full delay again. |
| `InvalidDelay(delay)` | The delay is outside 1 hour to 30 days. | Pick a value in range, in seconds. |
| `CallFailed(returnData)` | The target reverted when the op ran. | Decode `returnData`. Often the controller is not yet the owner or admin of the target. |
| `OnlySelf()` | `setDelay` or `rotateKey` was called directly. | Queue it as an op whose target is the controller. |

## CLI and keyfile messages

- **"Wrong password, or the keyfile was changed."** The password is wrong, or someone edited the scheme, public key or ciphertext. The file is authenticated, so any change fails. Try the password again; if it still fails, restore your backup.
- **"Use a password of at least 12 characters."** Keyfile passwords must be 12 characters or more.
- **"Keyfile public key does not match its seed."** The file was assembled from two different keys. Do not use it.
- **"Not signed."** You did not confirm the ten words, or stdin is not a terminal. Compare the fingerprint, then answer `y`, or pass `--yes` in scripts.
- **"Missing --flag"** and **"must be 0x-hex"**: a required option is missing or not hex. Run `latchkit help`.

## API and MCP

- **HTTP 429 "Too many requests. Try again in N s."** You hit a per-IP rate limit. The `retry-after` header says how many seconds to wait. Inspections allow 30 requests per 10 minutes.
- **HTTP 400** means the input is invalid, usually an address that is not 0x followed by 40 hex characters.
- **HTTP 502 "Could not read the chain"** means the RPC did not answer. Check [status](/status) and try again.
- An MCP client that gets no tools should POST to `/api/mcp` with `Accept: application/json, text/event-stream`. See [MCP](/docs/mcp).

## Still stuck

Check the [status page](/status) for RPC problems, then the [FAQ](/docs/faq). If you think you found a bug that affects funds, follow [disclosure](/docs/disclosure) instead of posting it publicly.
