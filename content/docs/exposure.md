---
title: Exposure
description: Check whether a single address relies on an ECDSA key, and whether that key's public half is already on-chain.
group: Console
order: 4
---
The exposure page at [/console/risk](/console/risk) is for a quick question about one address: could a large quantum computer take it, using only data that is public today? Where the [inspector](/docs/inspector) follows a contract's whole authority graph, the exposure check looks at one address and explains the answer in plain words.

## The three cases

An ordinary Ethereum-style address is the last 20 bytes of the hash of a secp256k1 public key. The hash hides the key until the owner signs something on-chain.

| What the chain shows | What it means |
|---|---|
| The address has sent at least one transaction | Every signed transaction lets anyone recover the public key. With the public key, Shor's algorithm on a large fault-tolerant quantum computer could compute the private key. The key is exposed. |
| The address has never sent a transaction | Only the hash is public. An attacker would first have to find a key that hashes to the address. Grover's algorithm only gives a square-root speedup on that search, which is not considered a practical attack at this size. The key is not exposed yet, but its first transaction will expose it. |
| The address holds contract code | It is not a key. What matters is who controls the contract, so the page points you to the inspector. A Latch account, hybrid account or controller is post-quantum. |

An address with EIP-7702 delegation code is still a wallet key, so it counts as ECDSA.

The quantum computers that could do this do not exist today. The reason to look now is that the public keys are permanent: [the quantum threat](/docs/quantum-threat) explains the timeline and the sources.

## What to do with the answer

- **Exposed and holding value or power:** move the value to a Latch [account](/docs/accounts), and the power to a [controller](/docs/controllers). There is no way to make an exposed key unexposed.
- **Not exposed yet:** avoid sending from it. If it holds admin power, the handover to a controller has to be signed by this key and will expose it, so move every power and all value in the same sitting and leave nothing behind.
- **A contract:** open it in the inspector.

You can save an address to your watchlist. The watchlist lives in this browser's `localStorage`; nothing about it is sent to the server.

## Sources and honesty

The check reads `eth_getCode`, the transaction count and the balance over RPC on the network you choose. It does not guess at amounts at risk and it does not estimate when a quantum computer might arrive. Claims about quantum computing on this page link to [the quantum threat](/docs/quantum-threat), where each one is cited.
