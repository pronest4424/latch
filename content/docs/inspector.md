---
title: Inspector
description: Follow who can change a Robinhood Chain contract down to the keys at the bottom, and see which of those keys are ECDSA.
group: Console
order: 2
---
The inspector at [/console/inspect](/console/inspect) answers one question: if someone held the right key, what could they change in this contract, and what kind of key is it? It reads the chain over RPC and changes nothing.

## What it follows

Give it an address and a network. The inspector builds an authority graph, up to four levels deep:

- **Proxy slots.** It reads the EIP-1967 implementation, admin and beacon slots. A ProxyAdmin can replace all of the code, so that path is marked as an upgrade. A proxy with no admin slot is probably UUPS, where the owner authorises upgrades.
- **Single-address roles.** It calls `owner`, `pendingOwner`, `admin`, `governance`, `guardian`, `pauser`, `minter`, `treasury` and `feeRecipient` where they exist.
- **AccessControl.** If the contract supports AccessControl, it lists the holders of `DEFAULT_ADMIN_ROLE` when the contract makes them enumerable, and says so when it does not.
- **Safes and timelocks.** For a Safe it lists the owners and the threshold, and reads its transaction guard. For an OpenZeppelin TimelockController it lists proposers and admins, because they still sign with their own keys.
- **Latch contracts.** A contract that answers `latchKind()` with the account, hybrid or controller tag, and whose code is a minimal proxy of the official Latch implementation for that tag on this network, is a post-quantum end point. Any contract can answer `latchKind()`, so one that does without being such a proxy is shown as "claims to be a Latch contract" and is not treated as post-quantum. For a controller it also shows the delay, and for a v2 controller whether its break-glass cold key is on.

## How keys are marked

Each address at the bottom of a path gets one of these marks:

| Mark | Meaning |
|---|---|
| ECDSA, key public | A wallet that has sent at least one transaction. Its secp256k1 public key is on-chain already. |
| ECDSA, key not yet public | A wallet that has never sent a transaction. Only the address, a hash of the key, is public until it does. |
| Post-quantum | A Latch account, hybrid account, ZK account or controller, or a Safe with a Latch guard bound to it and no modules. Only an ML-DSA (and for hybrids also SLH-DSA) signature moves it, or for a ZK account with proofs on, a proof that such a signature verified (the report says so); the guarded Safe also needs its owners. |
| Inherits | A Safe, timelock or owned contract: as strong as the keys behind it. |
| Renounced | Address zero: the power was given up. |

EIP-7702 delegated wallets still count as ECDSA keys.

## Findings and the score

Findings are sorted by level. An exposed ECDSA key that can upgrade the contract or holds owner or admin power is critical; other exposed keys are high; unexposed ECDSA keys are medium.

The score runs from 0 to 100. It is 0 when no ECDSA key sits at the bottom of any path. Otherwise it starts at 40, adds 15 per exposed key (up to 30), 20 if someone can upgrade the code, and 10 if any address in the graph holds ETH, then subtracts 25 if none of the ECDSA keys has a public key on-chain yet. It is a sorting aid, not a measure of risk in money.

A Safe whose guard is a genuine [LatchSafeGuard](/docs/latch-safe-guard) bound to it (its runtime code matches the compiled contract apart from the Safe and verifier addresses, and the verifier is the network's official `MLDSA44Verifier`), with no modules enabled, needs an ML-DSA-44 co-signature for every transaction. Its ECDSA owners alone cannot move anything, so the report lists them in the Safe's details and does not count them as ECDSA keys in the graph or the score. If the Safe has modules enabled (they run without the guard on Safe v1.3 / v1.4), or its modules cannot be read, the owners are counted as before and a finding says why.

## Builder record from HEY

On mainnet the report also asks [HEY Research Lab](https://heyresearch.xyz), an independent index of who is building on Robinhood Chain, whether it has published a project for the inspected contract. If it has, a separate panel shows HEY's status label in its own words, the Verified Builder mark when HEY shows it, the latest meaningful ship, the number of meaningful ships in 30 days and the latest change, with a link to the project on HEY.

- Nothing is shown when HEY has no project for the contract or cannot be reached. That says nothing about the contract.
- "Not measured" means HEY does not know, never zero.
- When HEY's project names a different contract, the panel says so and does not link the two.
- Building activity is not about keys. It never enters the exposure score above, and a busy builder can still sit behind one exposed ECDSA key.

The data comes from HEY's public Partner Card (`/api/v1/builder`), read by Latch's server with the integration name `latch` and kept for at most 60 seconds.

## Reports

Each run is stored on the server with a short id so you can share it; the same address on the same network is reused for one minute instead of being read again. The JSON is at `/api/inspections/<id>`. Inspections are rate limited per IP. The same engine runs in the CLI (`latchkit inspect`) and the [MCP server](/docs/mcp).

Below the steps, a report for a contract has a [migration plan](/docs/migration-plan) that encodes the handover calls for the new owner you give it, and every report has an [authority badge](/docs/badge) for a README or a website.

## Limits

The inspector only sees what the contract exposes through standard getters and slots. Custom roles, hard-coded addresses and role holders that are not enumerable need a manual check. See [limitations](/docs/limitations).
