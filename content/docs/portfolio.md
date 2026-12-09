---
title: Portfolio
description: One view of the Latch accounts and controllers you track, read live from the chain.
group: Console
order: 7
---
The portfolio at [/console/portfolio](/console/portfolio) gathers the accounts and controllers you track in this browser and reads their current state from Robinhood Chain. It is read-only: it shows what needs your attention and links to the page where you act on it.

## Where the list comes from

When you deploy or track an account, hybrid account or controller in the console, the browser records its address, kind, network, an optional label and the id of the key it uses. That list lives in `localStorage` and is never sent to our server. The portfolio reads each entry directly from the chain's public RPC.

## What it reads

For accounts and hybrid accounts, one call to `accountState()` returns:

- the nonce,
- the daily ETH limit, what has been spent today (UTC day) and so what is left,
- a pending limit raise and the time it can be applied,
- the guardian and recovery delay, if recovery is on,
- a pending recovery: the hash of the proposed key and the time it can run.

Plus the ETH balance. For controllers, `controllerState()` returns the nonce, the delay and the key hash, and the page reads recent `Queued`, `Executed` and `Cancelled` events to show what is waiting.

## What deserves attention

The portfolio puts these first, because each one is a change that will happen unless someone acts:

| Pending item | What happens if nobody acts | How to stop it |
|---|---|---|
| Daily limit raise | After one day anyone can apply it | `cancelDailyLimit`, or a new `setDailyLimit`, as a signed self-call |
| Guardian recovery | After the recovery delay anyone can install the new key | `cancelRecovery` as a signed self-call with the current key |
| Queued controller op | After the delay anyone can execute it, for 14 days | `cancel` with an ML-DSA signature |

If you did not start one of these, treat it as an incident: see [recovery and limits](/docs/recovery-and-limits) and [controllers](/docs/controllers).

## Sharing

Each tracked contract also has a public, read-only page at `/status/<kind>/<address>`, which anyone can open without the console. See [status pages](/docs/status-pages).

## Limits

The portfolio only knows about contracts this browser tracks. Open the console in another browser and the list is empty until you track them again; nothing is lost on-chain. Amounts are native ETH; the daily limit does not count ERC-20 tokens.
