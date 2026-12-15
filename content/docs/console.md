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
| Keys and locks | Keys, Accounts, Controllers, Safe guard, Portfolio, Watchtower | Make keys, deploy and run accounts, controllers and Safe guards, watch what you track, get alerts when they change. |
| Reference | Signing lab, Dev tools, Evidence, Assistant | Try the cryptography, rebuild digests, read test and gas results. |
| More | Credits, Developers | Optional extras and a quick reference for builders. |

On a phone the bar scrolls sideways; every page works at phone width.

## The network switch

The select box in the header chooses the network for the account tools: Robinhood Chain testnet (chain id 46630) or mainnet (chain id 4663). Testnet is the default. The choice is saved in this browser and applies to Accounts, Controllers, Portfolio and the signing pages. Next to it, a small marker shows the latest block our server's RPC probe has seen for that network, refreshed every 20 seconds.

The Inspector and Exposure pages take their own network choice per check, so you can survey mainnet while your account tools point at testnet.

## The wallet

Any browser wallet that announces itself through EIP-6963 can connect. The wallet has one job: pay gas for a transaction whose authority comes from a post-quantum signature. It cannot move funds out of a Latch account or queue a change on a controller on its own.

Before anything is sent, the console simulates the call with `eth_call`. If the signature is wrong, a deadline has passed or a daily limit would be exceeded, you see the error and nothing reaches the wallet. After the simulation passes, the console estimates gas, asks the wallet to send, and waits for the receipt.

## Break-glass pause (controller v2)

Where the v2 controller factory is deployed (mainnet and testnet), the controller form lets you choose **v1** or **v2 (break-glass pause)**.

A v2 controller's page shows whether its cold key is on, the cold key's ten words and the next break-glass nonce, and adds two panels:

- **Break-glass cold key.** Pick the cold key (a key from this browser, or a keyfile loaded from disk for this tab only; only its public key is used). The controller's own main key is refused. The change goes through the normal queue: the main key signs `setColdKey`, and it runs after the delay. Turning break-glass off is the same, with an empty key.
- **Break-glass pause.** Give the contract to pause. The page checks that it has code and, as advice, that `pause()` called from the controller would succeed. Load the cold keyfile, check the ten words of the digest, sign with the password, and your wallet relays `breakGlassPause`. It only pauses: unpausing goes through the queue and waits the full delay.

Keep the cold key as a separate keyfile, offline. See [LatchControllerV2](/docs/latch-controller-v2).

## ZK account

Where the ZK account factory is deployed (mainnet), the account form offers a third type, **ZK account**, with a box
for whether it accepts ZK proofs from the start. A ZK account's page has the usual tabs (its `execute` is the same as
an ML-DSA account's) plus **ZK proofs**: whether proofs are on, the proof verifier and program vkey, a signed switch
for the owner and an off-only switch for the guardian wallet. Its **Pay with a proof** panel (beta) signs an operation in
the browser, has the Latch prover make the proof on GitHub Actions (about 40 minutes) and then sends it from your
wallet. See [LatchZKAccount](/docs/latch-zk-account#making-a-proof).

## Safe guard

The Safe guard page at [/console/safe-guard](/console/safe-guard) adds an ML-DSA-44 co-signature to an existing Safe (v1.3 or v1.4):

- **Read a Safe.** Version, owners and threshold, nonce, modules (a module bypasses the guard, so the page warns) and the installed guard. A Latch guard bound to this Safe shows its key's ten words.
- **Deploy a guard.** Choose the ML-DSA-44 key (public key only) and deploy from your wallet. Offered where the v2 contracts are deployed (mainnet and testnet).
- **Install it.** The page gives the `setGuard(guard)` call to propose in the Safe app, from the Safe to itself.
- **Co-sign a Safe transaction.** Give the transaction's fields (or its Safe transaction hash), the nonce and the executor. The page checks the hash against the Safe's `getTransactionHash` and the digest against the guard's `digestFor`, shows the ten words, signs with the guard keyfile and outputs the co-signature block. Optionally it executes `execTransaction` from the connected wallet, which must be the executor, with the owners' signatures (or, for a 1-of-n Safe, the owner's own pre-validated signature).

A guard can freeze a Safe: if its keyfile is lost, nothing can execute again, removing the guard included. See [LatchSafeGuard](/docs/latch-safe-guard).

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
