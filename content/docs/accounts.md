---
title: Post-quantum accounts
description: How a Latch account holds funds and runs calls only with an ML-DSA-44 signature, and what it does around that.
group: Concepts
order: 3
---
A Latch account is a smart contract wallet. It holds ETH, tokens and NFTs, and it runs calls when it receives a valid
ML-DSA-44 signature over the exact batch. No ECDSA key can move anything out of it.

## How an operation runs

1. You build a list of calls (target, ETH value, calldata) and pick a deadline.
2. You sign the [account digest](/docs/digests-and-fingerprints) with your ML-DSA-44 key.
3. Anyone sends `execute(calls, deadline, sig)` to the account. Usually that is your own browser wallet, which pays gas.
4. The account checks the deadline, then the signature against the key it stores. If either fails it reverts with
   `Expired` or `InvalidSignature`.
5. It increments the nonce, applies the daily ETH limit, and runs the calls in order. If any call fails, the whole
   transaction reverts with `CallFailed(index, returnData)` and nothing happens, nonce included.

Batches are atomic. Approving a token and calling a contract that spends it can be one signature and one transaction.

## What else it does

- **Receives anything**: plain ETH transfers (it emits `Received`), and it answers the ERC-721 and ERC-1155 receiver
  hooks so NFTs can be sent to it safely.
- **Signs for dapps**: ERC-1271 `isValidSignature`, with its own [digest tag](/docs/digests-and-fingerprints) so a
  message signature can never become a transaction.
- **Rotates its key**: `rotateKey(newPk)` replaces the ML-DSA key. It can only be reached through a signed self-call
  inside `execute`, and it takes effect at once.
- **Limits ETH per day**: an optional cap on native ETH sent per UTC day. Lowering it is immediate; raising it waits
  one day.
- **Recovers a lost key**: an optional guardian can propose a new key, which installs only after a delay you choose
  (1 to 90 days) and which your current key can veto.

The last two are covered in [recovery and limits](/docs/recovery-and-limits).

## Admin changes are self-calls

Every setting is changed by the account calling itself: a call in the batch whose target is the account's own
address. `rotateKey`, `setDailyLimit`, `cancelDailyLimit`, `setGuardian` and `cancelRecovery` revert with `OnlySelf`
for any other caller. That means each one needs the same post-quantum signature as moving funds, and appears in the
signed calls where you can read it.

## How it is deployed

Accounts are small ERC-1167 proxies created by `LatchAccountFactory` with CREATE2. The factory deploys and initialises
the proxy in one transaction, so no one can set it up in between. The address is fixed by your public key, the
guardian, the recovery delay, the daily limit and a salt, and you can compute it with `predict` before deploying. See
[factories](/docs/factories).

The public key (1312 bytes) and an expanded form the verifier uses are written once into contract code (SSTORE2),
which keeps each signature check cheaper than re-reading and expanding the key every time.

## Reading an account

`accountState()` returns everything in one call: nonce, daily limit, spent today, any pending limit and when it
applies, guardian, recovery delay, and any pending recovery. `latchKind()` returns `keccak256("latch.account.v1")`,
which is how the site tells a Latch account from any other contract.

Anyone can view an account at `/status/account/<address>`. Contract details are in
[LatchAccount](/docs/latch-account).
