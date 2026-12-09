---
title: Readiness
description: A sourced dataset of how other chains sign transactions and whether their users can use post-quantum signatures yet.
group: Console
order: 5
---
The readiness page at [/console/chains](/console/chains) compares chains on one practical question: can a user protect funds with a post-quantum signature today, and if not, what is planned? It is a hand-curated dataset with a source link behind every entry, not live chain data.

## What each entry records

| Field | Meaning |
|---|---|
| Account signatures | The scheme ordinary user accounts sign with, for example secp256k1 ECDSA or Ed25519. |
| Consensus signatures | The scheme validators or sequencers sign with. A chain can be safe at one layer and exposed at the other. |
| Post-quantum path for users | One of: native (the chain itself accepts a post-quantum scheme), smart account (possible through contract code, like Latch), partial, or none. Each comes with a note and a link. |
| Roadmap | Official proposals or plans, each with a title, its own status, a date and a link. |
| Exposure | What is at risk on that chain today, in a sentence. |
| Status | A four-step ladder: not started, planned, in progress, ready. |
| Sources | The documents the entry rests on. |

The dataset also records when it was last checked and the method used. If the dataset is empty in your build, the page says so rather than showing made-up rows.

## How to read the ladder

The status describes what an ordinary user can do, not what a research team has published. A chain with a draft proposal is "planned"; one with code merged but not activated is "in progress"; "ready" means a user can sign with a post-quantum scheme on mainnet today. Robinhood Chain is an EVM chain: its accounts are ECDSA, and the route to post-quantum signatures today is a smart account such as a [Latch account](/docs/accounts).

## Watchlist

You can star chains to keep them at the top of your view. Stars are stored in this browser only.

## Using the data elsewhere

The same dataset is available to AI agents through the `chain_readiness` tool of the [MCP server](/docs/mcp), with an optional chain filter. If you find an entry that is out of date, follow [disclosure](/docs/disclosure) to tell us, and include the source that shows the change.
