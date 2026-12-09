---
title: Recovery and limits
description: The daily ETH limit and guardian recovery on Latch accounts, and exactly what each one does and does not stop.
group: Concepts
order: 6
---
Both kinds of Latch account carry two optional safety rails: a daily limit on native ETH and a guardian who can
replace a lost key after a delay. Both are set when the account is created and changed later only by a signed
self-call. The rules below are taken from `contracts/src/LatchAccountBase.sol`.

## Daily ETH limit

The limit caps the native ETH an account sends per UTC day (`block.timestamp / 1 days`). `execute` adds up the
`value` of every call in the batch; if that total is more than what is left today, the whole batch reverts with
`DailyLimitExceeded(requested, remaining)`. A limit of 0 means no limit.

| Change | What happens |
|---|---|
| Lower the limit, or set one where there was none | Applies immediately |
| Raise the limit, or remove it (set 0) | Scheduled for 1 day (`LIMIT_RAISE_DELAY`), emits `DailyLimitScheduled` |
| Apply a scheduled raise | Anyone calls `applyDailyLimit()` after the day has passed |
| Drop a scheduled raise | Signed self-call `cancelDailyLimit()`, or any new `setDailyLimit` |

The point of the one-day wait: if someone gets your key, or tricks you or an agent into signing, they cannot lift the
cap and empty the account in the same hour. You see `DailyLimitScheduled` on-chain and have a day to rotate the key
and cancel.

### What the limit does not cover

- **Tokens.** Only native ETH sent as call `value` counts. ERC-20 transfers and approvals, NFT transfers and other
  contract calls are not limited. Keep large token balances somewhere the limit is not your only defence, such as an
  account whose key sits offline.
- **Key changes.** A signed `rotateKey` takes effect at once. The limit slows draining ETH, not a takeover.

`remainingToday()` returns what can still be sent today (the largest `uint256` if there is no limit).

## Guardian recovery

A guardian is any address you trust to help if you lose your key: a second Latch account, a Safe, a friend's wallet.
Set it with `setGuardian(guardian, recoveryDelay)`, where the delay is between 1 and 90 days. Setting the guardian to
the zero address turns recovery off.

1. The guardian calls `initiateRecovery(newPk)` (on a hybrid account, both new keys). The account stores the
   proposal and sets `eta = now + recoveryDelay`, emitting `RecoveryInitiated`.
2. During the delay, your current key can veto with a signed self-call to `cancelRecovery()`. Changing the guardian
   with `setGuardian` also clears a pending recovery.
3. After `eta`, anyone can call `executeRecovery()`. It installs the new key and advances the nonce, so any signature
   made before the recovery is dead.

If the guardian calls `initiateRecovery` again, the new proposal replaces the old one and the delay starts over.
Rotating your key does not cancel a pending recovery; call `cancelRecovery` as well.

### Choosing a guardian and a delay

- The guardian proposes with an ordinary transaction from its own address. If that is an ECDSA wallet, a quantum
  attacker who took its key could start a recovery. The veto window is your defence, so watch for
  `RecoveryInitiated` and pick a delay longer than you could ever be away. A Latch account as guardian avoids the
  ECDSA dependency.
- A long delay protects you from a hostile guardian; a short one gets you back in sooner. You cannot have both.
- A guardian can never move funds. It can only propose a key, in public, that you can refuse.

## Watching both

`accountState()` returns the limit, today's spending, any pending raise and its time, the guardian, the delay and
any pending recovery. The public page `/status/account/<address>` shows the same, and the console's
[portfolio](/docs/portfolio) lists pending raises and recoveries across your tracked accounts.
