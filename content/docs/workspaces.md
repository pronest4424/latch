---
title: Workspaces
description: Keep a contract you plan to move off ECDSA in one place, with its inspection, its controller and your notes.
group: Console
order: 3
---
A workspace at [/console/workspaces](/console/workspaces) tracks one contract through a migration: from the first inspection to the moment its admin power sits behind a post-quantum [controller](/docs/controllers). Use it when you are moving a contract you run, or helping a team that runs one.

## What a workspace holds

Each workspace stores:

- a name you choose,
- the network (testnet or mainnet) and the contract address,
- a status that records how far the move has gone,
- the id of the latest [inspection](/docs/inspector) of the contract,
- the address of the Latch controller meant to take over, once there is one,
- free-text notes.

The server keeps workspaces in its database with a created and updated time. They hold addresses and notes, never keys.

## Private to this browser

There are no accounts or logins. The first time you open the console, your browser makes a random workspace token and keeps it in `localStorage`. Every workspace request sends that token in the `x-latch-owner` header, and the server only returns workspaces created with the same token.

That has two consequences:

- Another person, or another browser of yours, cannot see your workspaces.
- If you clear site data, the token is gone and so is your way back to those workspaces. Note the addresses you care about somewhere else too.

The token identifies a browser, not a person. Treat it like a bookmark, not a password.

## A typical flow

1. Inspect the contract and create a workspace from the result.
2. Read the findings. List every ECDSA key that holds owner, admin or upgrade power.
3. Make an ML-DSA key on the [keys](/docs/keys) page and deploy a controller with a delay your users can live with.
4. From the current admin key, hand each power to the controller: `transferOwnership`, the ProxyAdmin owner, or a grant of `DEFAULT_ADMIN_ROLE` followed by renouncing the old holder.
5. Inspect again. When every path ends in a post-quantum key, the move is done.

The [controllers](/docs/controllers) and [latch-controller](/docs/latch-controller) pages explain what the controller can and cannot do once it holds the power.
