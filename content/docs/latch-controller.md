---
title: LatchController
description: The timelocked admin controller that queues changes with an ML-DSA-44 signature, shows them in public and runs them after a delay.
group: Contracts
order: 4
---
`LatchController` is meant to become the `owner`, the `DEFAULT_ADMIN_ROLE` holder or the ProxyAdmin owner of the
contracts you run. Every admin action then follows the same path: it is queued with an ML-DSA-44 signature, published
in full in an event, waits a delay, and can then be executed by anyone. A queued action can be cancelled with another
signature.

Exact signatures live in `contracts/src/LatchController.sol`.

## Constants

| Name | Value |
|---|---|
| `MIN_DELAY` | 1 hour |
| `MAX_DELAY` | 30 days |
| `GRACE` | 14 days |
| `ACTION_QUEUE`, `ACTION_CANCEL` | 1, 2 |
| `STATUS_UNSET`, `STATUS_QUEUED`, `STATUS_DONE`, `STATUS_CANCELLED` | 0, 1, 2, 3 |

## Lifecycle of an op

An op is identified by `opId = keccak256(abi.encode(target, value, keccak256(data), salt))`. The salt lets you queue
the same call twice.

```text
queue (signed) ---> waits delay ---> execute (anyone, within GRACE)
      \
       `--> cancel (signed), any time while queued
```

### Queue

```sol
function queue(address target, uint256 value, bytes calldata data, bytes32 salt, bytes calldata sig)
    external returns (bytes32 opId);
```

Anyone may submit. The signature must be ML-DSA-44 over:

```text
keccak256(abi.encode(
  keccak256("latch.controller.v1"), block.chainid, address(controller),
  nonce, uint8(1), opId
))
```

`opDigest(action, opId)` returns this digest at the current nonce. On success the nonce goes up by one, the op gets
`eta = block.timestamp + delay`, and `Queued(opId, target, value, data, salt, eta)` is emitted with the full
calldata, so anyone watching can read exactly what will change. An op id can only be used once:
`OpAlreadyExists(opId)` if it was ever queued, even if it was later done or cancelled.

### Execute

```sol
function execute(address target, uint256 value, bytes calldata data, bytes32 salt)
    external returns (bytes memory result);
```

Anyone may call once `eta <= block.timestamp < eta + GRACE`. Before that it reverts with `OpNotReady(opId, eta)`;
after the grace window with `OpExpired(opId, deadline)`, and the op can never run. The value is paid from the
controller's own balance, not from the caller. If the target call fails, it reverts with `CallFailed(returnData)`
and the op stays queued. Success marks it done and emits `Executed(opId, target, value, data, salt)`.

### Cancel

```sol
function cancel(bytes32 opId, bytes calldata sig) external;
```

Needs a signature over `opDigest(2, opId)`. Only a queued op can be cancelled (`OpNotQueued(opId)` otherwise).
Cancelling uses a nonce and emits `Cancelled(opId)`.

## Changing the controller itself

`setDelay(newDelay)` and `rotateKey(newPk)` are `onlySelf`. The only way to call them is to queue an op with
`target == address(controller)` and execute it after the current delay. So a stolen key cannot shorten the delay or
swap the key without everyone seeing it first and waiting it out. `DelayChanged(oldDelay, newDelay)` and
`KeyRotated(oldKeyHash, newKeyHash)` record the change. A delay outside 1 hour to 30 days reverts with
`InvalidDelay(delay)`.

## Views

| View | Returns |
|---|---|
| `latchKind()` | `keccak256("latch.controller.v1")` |
| `controllerState()` | `(nonce, delay, keyHash)` |
| `getOp(opId)` | `(status, eta)` |
| `hashOp(target, value, data, salt)` | The op id |
| `opDigest(action, opId)` | The digest to sign at the current nonce |
| `delay()`, `nonce()`, `publicKey()`, `keyHash()` | Current values |

## Handing it control

- Ownable: call `transferOwnership(controller)` from the current owner. If the contract uses two-step ownership,
  queue `acceptOwnership()` on the controller afterwards.
- AccessControl: grant `DEFAULT_ADMIN_ROLE` to the controller, check it works with a harmless queued op, then
  renounce the old admin's role. Until you renounce, the old ECDSA key still has full power.
- Proxies: transfer the ProxyAdmin (or the UUPS owner) to the controller.

The [Inspector](/docs/inspector) shows whether any ECDSA path to admin power remains afterwards.

## Need a fast pause?

A queued `pause()` waits the full delay. [`LatchControllerV2`](/docs/latch-controller-v2) adds a separate cold key
that can pause a protected contract in one block and can do nothing else.

## Gotchas

- The nonce is shared by queue and cancel. Signatures must be made in the order they will be submitted.
- Anyone can execute a ready op, so do not queue anything you are not happy to see run at eta.
- An op that fails at execute time stays queued and can be retried until the grace window ends.
- The controller accepts ETH (`Received` event) so it can pay `value` on ops.

```embed gas
```
