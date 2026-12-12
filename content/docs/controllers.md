---
title: Timelocked admin controllers
description: A contract that holds admin power, accepts changes only with an ML-DSA-44 signature, and makes every change wait in public.
group: Concepts
order: 5
---
Many contracts answer to one admin: `owner()`, a ProxyAdmin, or `DEFAULT_ADMIN_ROLE`. A Latch controller takes that
role. From then on, every admin change needs an ML-DSA-44 signature, is published on-chain with its full calldata,
and can only run after a delay. Users and monitors can read the pending change and react before it happens.

## The life of a change

1. **Queue.** You sign a queue digest for the change (target, ETH value, calldata, salt) and anyone submits
   `queue(target, value, data, salt, sig)`. The controller checks the signature, increments its nonce and records
   `eta = now + delay`. It emits `Queued(opId, target, value, data, salt, eta)`, so the exact call is public.
2. **Wait.** Nothing can run before `eta`. Executing early reverts with `OpNotReady(opId, eta)`.
3. **Execute.** Once `eta` has passed, anyone may call `execute(target, value, data, salt)`. No signature is needed
   at this step: the queue already proved who asked. The call must happen within 14 days of `eta` (`GRACE`);
   after that it reverts with `OpExpired` and you queue it again with a new salt.
4. **Or cancel.** At any time before execution, a signed `cancel(opId, sig)` drops the change.

A change runs at most once. Queuing the same target, value, data and salt twice reverts with `OpAlreadyExists`; use
a new salt to repeat an action. `getOp(opId)` returns the status (0 unset, 1 queued, 2 done, 3 cancelled) and `eta`.

ETH sent by an executed change comes from the controller's own balance.

## The delay

You choose the delay when you deploy: between 1 hour (`MIN_DELAY`) and 30 days (`MAX_DELAY`). Pick it from the point
of view of the people who depend on the contract: how long do they need to notice a pending upgrade and leave?

Changing the delay and rotating the controller's key are themselves queued changes with the controller as target
(`setDelay`, `rotateKey`). They wait the current delay like anything else, so a stolen key cannot shorten the wait
before using it.

## Handing over admin power

Make the controller the admin of the contracts it protects:

- `Ownable`: call `transferOwnership(controller)` from the current owner. If the contract uses a two-step
  transfer, the controller then has to queue and execute `acceptOwnership()`.
- `AccessControl`: grant `DEFAULT_ADMIN_ROLE` to the controller, then renounce it from the old key. Until you
  renounce, the old ECDSA key still has full power.
- Proxies: transfer the ProxyAdmin (or the proxy's admin) to the controller.

Afterwards run the [inspector](/docs/inspector) on the protected contract. It should show the controller and its
delay, with no ECDSA key left at the bottom of any path.

## What the controller does not do

- It does not judge a change. A valid signature queues anything; the delay is what gives people time to object.
- It has no guardian and no daily limit. If you lose the controller's key, queued changes can still be executed, but
  nothing new can be queued. Back the key up.
- Its nonce is shared by queue and cancel. Sign one operation at a time, or sign each for the nonce it will meet.

## Break-glass pause (v2)

A v2 controller (`LatchControllerV2`) adds a second ML-DSA-44 key, the cold key, that can call `pause()` on a contract the controller is allowed to pause, without waiting for the delay, and do nothing else. It is off until you set it, and setting, rotating or clearing it is itself a queued change. In the console, choose v2 when you deploy (where the v2 factory exists), then use the controller page's cold key and break-glass panels; see [console](/docs/console#break-glass-pause-controller-v2) and [LatchControllerV2](/docs/latch-controller-v2). v1 controllers cannot be upgraded to v2: deploy a v2 controller and hand it the admin power with a queued change.

## Reading a controller

`controllerState()` returns the nonce, delay and key hash. `latchKind()` returns `keccak256("latch.controller.v1")`.
The public page `/status/controller/<address>` shows the delay and recent `Queued`, `Executed` and `Cancelled`
events. Contract details are in [LatchController](/docs/latch-controller).
