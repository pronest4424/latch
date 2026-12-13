---
title: LatchControllerV2 (break-glass pause)
description: LatchController plus a separate cold key that can pause a protected contract at once, and do nothing else.
group: Contracts
order: 7
---
`LatchControllerV2` is [`LatchController`](/docs/latch-controller) with one addition: a second ML-DSA-44 key, the
cold key, that can call `pause()` on a protected contract without waiting for the timelock. Everything else is the
same contract: queue, cancel, execute, the delay, key rotation, the digests and `latchKind()`.

Status: live on Robinhood Chain mainnet and testnet. `LatchControllerV2Factory` is
`0x431144B4239D9469C546383727e2bde409566651` on mainnet (implementation `0xb89b5873874021c567853f5217667d173794Dfe5`)
and `0x0DAf6032027a1416E5E0d7f1A12711b064043BaD` on testnet (implementation
`0x1aD286F7236638987945CA99764F622a2CCc71Ed`), all source-verified on Sourcify. A testnet run created a v2 controller, installed a cold key through the queue and paused
a demo contract with it; the transactions are on the [evidence](/console/evidence) page. Controllers created from the
v1 factory keep working as they are and cannot be upgraded to v2 (they are ERC-1167 clones). Exact signatures live
in `contracts/src/LatchControllerV2.sol` and `contracts/src/LatchControllerV2Factory.sol`. Not audited.

## Why a break-glass pause

A timelock is what makes a stolen admin key slow and visible. It also makes the owner slow: when a bug is found in a
protected contract, a `pause()` that has to wait a day arrives after the damage. The cold key closes that gap and
nothing more.

- It can only call `pause()` (selector `0x8456cb59`), with no arguments and no value. It cannot unpause, upgrade,
  transfer ownership, move funds or change the controller.
- Unpausing, the fix and everything after it still go through the normal queue and delay.
- Each signature works once, for one target: the digest binds the chain, the controller, the target and a separate
  break-glass nonce.
- Anyone may submit the signature, so a watcher bot can hold a pre-signed pause for one target. It cannot do
  anything else with it.

## Turning it on

The cold key is off by default. Set it with a queued op on the controller itself, like `setDelay` and `rotateKey`:

```text
queue(target = controller, value = 0, data = setColdKey(coldPublicKey), salt)  -- signed by the main key
... wait the delay ...
execute(controller, 0, setColdKey(coldPublicKey), salt)                         -- emits ColdKeySet
```

`setColdKey(bytes)` takes a 1,312-byte ML-DSA-44 public key. It refuses the controller's own main key
(`ColdKeyIsHotKey()`), because the point is a second key kept offline. Pass empty bytes to turn break-glass off
again; pass another key to rotate it. Both are queued, so they are public and delayed too.

The controller must actually be allowed to pause the target: make it the pauser or give it the pauser role.

## Pausing

```sol
function breakGlassDigest(address target) external view returns (bytes32);
function breakGlassPause(address target, bytes calldata coldSig) external;
```

```text
digest = keccak256(abi.encode(
  keccak256("latch.controller.v1"), block.chainid, address(controller),
  breakGlassNonce, uint8(3), target
))
```

Sign the digest with the cold key (context `latch/v1`, as every Latch signature) and submit it. On success the
target is paused in the same block, the break-glass nonce goes up by one, and
`BreakGlassPauseExecuted(target, nonce, digest)` is emitted.

| Revert | When |
|---|---|
| `ColdKeyNotSet()` | Break-glass is off |
| `BreakGlassNoCode(target)` | The target has no code |
| `InvalidSignature()` | Not signed by the cold key, wrong target, or already used |
| `BreakGlassCallFailed(returnData)` | The target's `pause()` reverted, for example because the controller is not its pauser, or it has no `pause()` |

A failed call does not use up the nonce.

## Views

| View | Returns |
|---|---|
| `coldKeyHash()` | keccak256 of the cold public key, or zero when off |
| `coldPublicKey()` | The cold public key, or empty |
| `breakGlassNonce()` | The nonce the next pause signature must use |
| `breakGlassDigest(target)` | The digest to sign for `target` now |
| `ACTION_BREAK_GLASS_PAUSE`, `PAUSE_SELECTOR` | `3`, `0x8456cb59` |

## Risks to weigh

- A stolen cold key can pause your contract again after every unpause until you clear or rotate the key, which takes
  one delay. That is an outage, not a loss of funds.
- A lost cold key only means you have no fast pause; the main key still controls everything through the queue.
- The cold key is an ML-DSA-44 key like any other Latch key: keep its keyfile offline and backed up.

## Moving to v2

Deploy a v2 controller with `LatchControllerV2Factory.create(pk, delay, salt)` (same salt scheme as v1), then hand
it control the way you would any controller: from a v1 controller, queue `transferOwnership(v2)` (or the role grant)
on the protected contract and execute it after the delay.

## Tests

`contracts/test/LatchControllerV2.t.sol` covers the v1 surface, cold key set, rotate and clear, every revert above,
replay, target binding and that a pause leaves the nonce, delay, key and balance alone.
`contracts/test/E2EV2.t.sol` runs the full flow with the real verifier and signatures made by `@noble/post-quantum`.
