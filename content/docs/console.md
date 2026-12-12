---
title: Console overview
description: What the Latch console is for, how its pages are grouped, and how the network switch and wallet fit in.
group: Console
order: 1
---
The console at [/console](/console) is where you survey who controls a contract, make post-quantum keys, and put accounts and admin controllers on Robinhood Chain. It runs in your browser. Keys are generated, encrypted and used for signing on your device; the server never sees a secret key and never signs anything.

## How the pages are grouped

The navigation bar along the top of the console has four groups.

| Group | Pages | What they do |
|---|---|---|
| Survey | Overview, Inspector, Workspaces, Exposure, Readiness | Find ECDSA keys that hold power today and plan a move. Read-only. |
| Keys and locks | Keys, Accounts, Controllers, Portfolio, Watchtower | Make keys, deploy and run accounts and controllers, watch what you track, get alerts when they change. |
| Reference | Signing lab, Dev tools, Evidence, Assistant | Try the cryptography, rebuild digests, read test and gas results. |
| More | Credits, Developers | Optional extras and a quick reference for builders. |

On a phone the bar scrolls sideways; every page works at phone width.

## The network switch

The select box in the header chooses the network for the account tools: Robinhood Chain testnet (chain id 46630) or mainnet (chain id 4663). Testnet is the default. The choice is saved in this browser and applies to Accounts, Controllers, Portfolio and the signing pages. Next to it, a small marker shows the latest block our server's RPC probe has seen for that network, refreshed every 20 seconds.

The Inspector and Exposure pages take their own network choice per check, so you can survey mainnet while your account tools point at testnet.

## The wallet

Any browser wallet that announces itself through EIP-6963 can connect. The wallet has one job: pay gas for a transaction whose authority comes from a post-quantum signature. It cannot move funds out of a Latch account or queue a change on a controller on its own.

Before anything is sent, the console simulates the call with `eth_call`. If the signature is wrong, a deadline has passed or a daily limit would be exceeded, you see the error and nothing reaches the wallet. After the simulation passes, the console estimates gas, asks the wallet to send, and waits for the receipt.

## What stays in this browser

The console keeps its state in `localStorage` under one entry:

- your encrypted keyfiles (see [Keys](/docs/keys)),
- the accounts and controllers you track, per network,
- your watchlist of addresses and chains,
- the network choice,
- an anonymous workspace token that keeps your [workspaces](/docs/workspaces) private to this browser.

Clearing site data removes all of it. Download key backups first.

## Where to start

- To see who can change a contract today, open the [inspector](/docs/inspector).
- To make your first key and account, follow the [quick start](/docs/quick-start).
- To learn the model first, read [accounts](/docs/accounts) and [controllers](/docs/controllers).
