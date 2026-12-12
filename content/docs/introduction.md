---
title: Introduction
description: What Latch is, what it protects, and where to start.
group: Start
order: 1
---
Latch moves the keys that control contracts and treasuries on Robinhood Chain from ECDSA to post-quantum
signatures (NIST FIPS 204 and FIPS 205). The signatures are checked on-chain, in Solidity, by verifier contracts that
anyone can read.

Most contracts today answer to a secp256k1 key: an `owner()`, a proxy admin, a Safe signer or a deployer. Once that
key has signed a transaction, its public key is public for good. A large enough quantum computer could work back from
that public key to the private key. Latch gives you places to move that power to, where an ECDSA key has no say.

## What you get

| Piece | What it does |
|---|---|
| [Post-quantum account](/docs/accounts) | A smart account that runs a batch of calls only with an ML-DSA-44 signature. Daily ETH limit, optional guardian recovery. |
| [Hybrid account](/docs/hybrid-accounts) | The same account, but every operation needs an ML-DSA-44 and an SLH-DSA-SHA2-128s signature over the same digest. |
| [Admin controller](/docs/controllers) | Holds `owner`, `DEFAULT_ADMIN_ROLE` or a ProxyAdmin. Every change needs an ML-DSA-44 signature, then waits in public for 1 hour to 30 days. |
| [Inspector](/docs/inspector) | Follows who can change a contract down to the keys at the bottom, and marks the ECDSA keys whose public key is already on-chain. |
| [latchkit](/docs/latchkit) | Offline CLI: generate keys, build digests, sign, verify and produce calldata. |
| [MCP server](/docs/mcp) | Read-only tools for AI agents: digests, fingerprints, signature checks, inspections, docs search. |

## One rule runs through all of it

The wallet that sends a Latch transaction has no power. It pays gas and nothing else. What decides whether a call runs
is a post-quantum signature over a 32-byte digest that names the chain, the contract, a nonce and the exact calls. You
can relay with MetaMask, a script or a friend's wallet; if the signature does not match, the contract reverts.

Your post-quantum keys stay with you. The console keeps them encrypted in your browser and `latchkit` keeps them in a
password-protected file. The Latch server never signs anything and never stores a key.

## What Latch is not

- Not audited. Treat every contract as experimental and start on [testnet](/docs/testnet).
- Not affiliated with Robinhood. Latch runs on Robinhood Chain like any other project.
- Not a guarantee against every future attack. The schemes are designed to resist known quantum attacks; see
  [limitations](/docs/limitations) for what that does and does not cover.
- Not something you need a token for. The LATCH token (`0x06629946F09d1ccC242a45e15836376DD45607A0`, Robinhood Chain mainnet) only gives a holder discount on paid [credits](/docs/credits).

## Where to start

- New to the problem: read [the quantum threat](/docs/quantum-threat).
- Want to try it: follow the [quick start](/docs/quick-start) on testnet.
- Want to know how it works: start with [keys and signatures](/docs/keys-and-signatures) and
  [digests and fingerprints](/docs/digests-and-fingerprints).
- Building an agent: see [/agents](/agents) and the [MCP reference](/docs/mcp).
