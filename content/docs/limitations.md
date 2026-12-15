---
title: Limitations
description: What Latch does not do yet, what it costs, and where trust still rests on ordinary keys and services.
group: Security
order: 2
---
Latch is early software. It is not audited and it is not affiliated with Robinhood. This page lists the limits we know about so you can decide what to put behind it. The table below comes from the published evidence file; the sections after it describe limits that follow directly from the code.

```embed limitations
```

## Review status

No external audit has taken place. The contracts, verifiers, SDK and CLI were written for this project and are tested against the `@noble/post-quantum` library and, for the verifiers, against NIST's ACVP sigVer vectors, but tests are not a review. Start on testnet, and keep amounts small until you have read the code yourself.

The newer contracts, [`LatchControllerV2`](/docs/latch-controller-v2), [`LatchSafeGuard`](/docs/latch-safe-guard) and `LatchBatchVerifier`, are tested in Foundry and deployed on mainnet and testnet (2026-12-13); the end-to-end run with real signatures was on testnet. A Safe guard can freeze a Safe for good if its ML-DSA key is lost; read its page before installing one.

[`LatchZKAccount`](/docs/latch-zk-account) (2026-12-15, mainnet) had an internal review only, which is not an audit. With proofs on it also trusts SP1 and its Groth16 setup, and a proof takes about 35 minutes to make today.

## Cost

Post-quantum signatures are large (2,420 bytes for ML-DSA-44, 7,856 bytes for SLH-DSA-SHA2-128s) and are checked in ordinary contract code, not a precompile. Every `execute` pays for that check. A hybrid account checks two signatures and costs noticeably more. Measured figures live on the [evidence](/docs/evidence) page:

```embed gas
```

Setting or rotating an ML-DSA key also costs more than you might expect: the contract expands the public key once and writes the key and its expanded form into a single code blob (SSTORE2), so later checks are cheaper.

## What the account limits cover

- The daily limit counts **native ETH only**, summed over the `value` of every call in a batch. ERC-20 transfers, approvals, NFT moves and arbitrary contract calls are not capped. A signed batch can still move tokens.
- A day is a UTC day (`block.timestamp / 1 days`), not a rolling 24 hours.
- Key rotation through `rotateKey` (or `rotateKeys` on a hybrid account) takes effect immediately. Only guardian recovery is delayed. If someone has your key, they can rotate it away from you.

## Keys and wallets outside Latch

- A relayer wallet pays gas. It is usually an ECDSA wallet, and it sees every call before it lands. It cannot change them, but it can decline to send them or delay them until the deadline passes.
- The guardian is an ordinary address. If it is an ECDSA wallet, a quantum attacker who recovers that key could start a recovery. The owner can still veto during the recovery delay, so pick a delay long enough for you to notice.
- Contracts you protect with a controller are only as safe as their other admin paths. A second owner, a forgotten role or an old proxy admin still counts.

## Where keys live

The console stores encrypted keyfiles in your browser's local storage. Browser extensions, malware and shared computers can reach it. Encryption uses scrypt and AES-256-GCM with a password of at least 12 characters; a weak password weakens the file. Download a backup and keep it offline. Losing both the file and the password loses the key; Latch cannot recover it.

## Parameter choice

ML-DSA-44 is NIST security category 2 and SLH-DSA-SHA2-128s is category 1. These are the smallest parameter sets in their standards, chosen to keep signatures and gas manageable. They are designed to resist known quantum attacks, not every future one.

## Networks and data

- Testnet comes first. Check the [contracts](/docs/contracts) page for which networks have deployments.
- The site reads the chain through public RPC endpoints. A dishonest or stale RPC can show wrong balances, nonces or inspection results. Signing itself does not depend on the RPC, but the digest you sign includes a nonce you read from it.
- The inspector follows common authority patterns (owners, proxy admins, AccessControl, Safes, timelocks). It can miss custom ones. Treat its report as a starting point.
- The public API and MCP server are rate limited and may change without notice.
