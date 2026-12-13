---
title: Migration plan
description: The exact calls that hand a contract's owner, proxy admin and AccessControl admin to your Latch controller, with an advisory simulation.
group: Console
order: 2.1
---
Every authority report for a contract ends with a **Migration plan** section. Give it the address that should take over, normally your [Latch controller](/docs/latch-controller), and it reads who holds each admin power right now, names who must send each call, and encodes the calldata. It reads the chain only: nothing is signed or sent, and it never sees a key.

The [How to fix](/docs/inspector) steps above it explain the recipe; the migration plan gives the concrete calls for one new owner.

## What it reads

| Power | How it is found | The call | Sent by |
|---|---|---|---|
| Proxy admin held by a wallet | EIP-1967 admin slot holds a plain address | `changeAdmin(newOwner)` on the proxy | the admin wallet |
| Proxy admin held by a ProxyAdmin contract | the admin contract answers `owner()` | `transferOwnership(newOwner)` on the ProxyAdmin | the ProxyAdmin's owner |
| Ownable | `owner()` | `transferOwnership(newOwner)` | the owner |
| Ownable2Step | `pendingOwner()` also answers | then `acceptOwnership()` (follow-up) | the new owner |
| AccessControl | `supportsInterface(0x7965db0b)` or `hasRole` answers | `grantRole(DEFAULT_ADMIN_ROLE, newOwner)`, then `renounceRole` for each listed holder (follow-ups) | a current holder, then each holder |
| AccessControlDefaultAdminRules | `defaultAdmin()` answers | `beginDefaultAdminTransfer(newOwner)`, then `acceptDefaultAdminTransfer()` after the contract's delay (follow-up) | the default admin, then the new owner |

Powers already held by the new owner are skipped. When the sender is a Safe, the step says to propose it in the Safe app; when it is a Latch controller, the step carries the `latchkit` commands to make the digest, sign it and build the `queue` call, because a controller runs every call after its delay.

## Checks on the new owner

The plan says what the new owner is. A Latch controller is what you want. A Latch account works but runs changes at once, without a public delay. Anything else gets a warning, and an address with no code at all (a plain wallet key, or a typo) gets a loud one: handing power to an ECDSA key does not remove an ECDSA key.

## Simulation

With **Simulate each call** on, each handover call runs with `eth_call` from the address that must send it, at the current block, and shows whether it passes or reverts with the revert reason. This is advisory:

- Each call runs alone against today's state. The steps are not chained.
- Follow-up steps are not simulated: they only work after an earlier step has run.
- A pass is not a guarantee. The state can change before you send, and some contracts behave differently for a real transaction.

## What it does not cover

- Roles other than `DEFAULT_ADMIN_ROLE` (minter, pauser, upgrader and so on) stay where they are. The new owner can re-grant them once it holds the admin role.
- Role holders a contract does not list on-chain cannot be named. Find them from `RoleGranted` events in the explorer.
- Safe owners are not changed. Change them in the Safe app, or protect the Safe with a [Latch Safe guard](/docs/latch-safe-guard).
- Custom admin patterns (`setAdmin`, `setGovernance` and the like) are not generated. Check the authority graph for powers the plan does not mention.
- A ProxyAdmin can administer several proxies: moving its ownership moves upgrade power over all of them, and the plan says so.

## After you send

Send the handover calls from the current holders, run any follow-ups through the new owner, then re-inspect.

When a step's sender is a wallet key (ECDSA), the plan has a **Send** button for it. Connect that same wallet: the call
is simulated with `eth_call` first, then your wallet asks you to sign and send it, and the step shows the confirmed
transaction. Once a call is confirmed, **Re-inspect now** reads the chain again, so the report and its
[badge](/docs/badge) show the new owner. Steps sent by a Safe, a Latch controller or another contract are not sent
from here: propose them in the Safe app, or queue them with `latchkit` as the step shows. When no ECDSA key is left in control, the report says so. Rehearse the whole move on [testnet](/docs/testnet) first; Latch contracts are not audited.

## API

`POST /api/migration-plan` with `{ "network": "mainnet", "target": "0x…", "newOwner": "0x…", "simulate": true }` returns `{ plan, simulation }`. `plan` has `newOwnerKind`, `block`, `summary`, `warnings` and `steps` (each with `key`, `surface`, `title`, `detail`, `from`, `fromKind`, `to`, `data`, `followUp` and, for controller senders, `commands`). `simulation` is null unless asked for; otherwise one entry per step with `key`, `ok` (true, false, or null when not simulated) and `note`. Limit: 30 requests per 10 minutes per IP. See the [HTTP API](/docs/api).
