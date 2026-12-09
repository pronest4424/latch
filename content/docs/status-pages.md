---
title: Status pages
description: Public, read-only pages for the Latch service and for any Latch account or controller, readable without a wallet.
group: Console
order: 13
---
Latch has two kinds of public status page. Neither needs a wallet or a login, and neither can change anything.

## System status

[/status](/status) shows whether the Latch service and the networks it depends on are answering. The server probes each service every 30 seconds and keeps the last 60 results per service:

- the API and its database,
- the public MCP server,
- the inspector engine,
- the Robinhood Chain mainnet and testnet RPC endpoints, with chain id, latest block, gas price and latency,
- the shared verifiers and factories on each network, checked with `eth_getCode`. Contracts that are not deployed yet show as not deployed, not as down.

Each service has a row of 60 slots, one per probe; hover or focus a slot to see its time in UTC and its latency. Incidents are derived from consecutive failed probes. The page refreshes itself every 30 seconds. The same data is JSON at `/api/system-status`.

## Contract pages

Every Latch account, hybrid account and controller has a page anyone can open:

```text
/status/account/<address>?network=testnet
/status/hybrid/<address>?network=testnet
/status/controller/<address>?network=mainnet
```

The network defaults to testnet. The page reads the contract live from the chain each time it loads.

For an account or hybrid account it shows:

- the ETH balance and the nonce,
- the daily limit, what was spent today (UTC) and what is left,
- a pending limit raise and when it can apply,
- the guardian and recovery delay, if recovery is on,
- a pending recovery and when it can run.

For a controller it shows the delay and the recent `Queued`, `Executed` and `Cancelled` events, read from a bounded range of recent blocks, so the queue anyone can act on is visible in one place.

The page first calls `latchKind()`. If the contract does not answer with the tag for the kind in the URL, the page says it is not a Latch contract of that kind and shows nothing else, rather than guessing.

## Why share one

A controller's timelock only protects users who can see what is queued. Link the controller's status page from your project's docs or README so users can check pending admin changes without tools. For an account, the page is a quick way to show a team or an auditor its limits and recovery settings without giving anyone console access.

See [controllers](/docs/controllers) and [recovery and limits](/docs/recovery-and-limits) for what each value means.
