---
title: Changelog
description: What has changed in Latch, starting with everything in the repository that has not been released yet.
group: Project
order: 2
---
Latch has no tagged release yet. Everything below is in the repository and still unreleased; names, interfaces and formats can change before a first release. Deployed addresses, gas figures and test results are not listed here because they come from live data: see [contracts](/docs/contracts) and [evidence](/docs/evidence).

## Unreleased

### Contracts

- `MLDSA44Verifier`: a stateless ML-DSA-44 verifier written from FIPS 204, pure mode with a context string. Offers `verify` from the public key and `verifyExpanded` from a precomputed expanded key, plus `expandKey`. Malformed input returns false instead of reverting.
- `SLHDSASha2128sVerifier`: a stateless SLH-DSA-SHA2-128s verifier written from FIPS 205, using the SHA-256 precompile.
- `LatchMLDSAKey`: shared key storage that writes the public key and its expanded form once into an SSTORE2 blob.
- `LatchAccount` and `LatchHybridAccount`: smart accounts that run signed batches of calls with a sequential nonce and a deadline, support ERC-1271, cap native ETH per UTC day (raises wait one day), and offer optional guardian recovery with a delay of 1 to 90 days that the owner can veto. The hybrid account needs ML-DSA-44 and SLH-DSA-SHA2-128s signatures over the same digest.
- `LatchController`: a timelocked admin controller. Ops are queued with a signature, published in full in the `Queued` event, wait a delay of 1 hour to 30 days, and can run within a 14-day grace window or be cancelled with a signature.
- Factories for all three, using ERC-1167 proxies and CREATE2. `create` is idempotent and `predict` returns the address in advance; the salt binds the key and every setup parameter.
- `latchKind()`, `accountState()` and `controllerState()` views so tools can identify a Latch contract and read its state in one call.

### SDK and CLI

- `src/lib/latch`: digest builders for accounts, controllers and ERC-1271; the ten-word fingerprint; ML-DSA-44 and SLH-DSA-SHA2-128s keygen, sign and verify with the `latch/v1` context; ABIs and calldata encoders; chain definitions for Robinhood Chain mainnet and testnet.
- The `latchkey/v1` keyfile: an encrypted seed (scrypt and AES-256-GCM) that works the same in the browser and the CLI.
- `latchkit`: keygen, show, digest, fingerprint, sign (after you confirm the ten words), verify, calldata for accounts, hybrid accounts and controllers, random salts, and a read-only `inspect`.

### Site and services

- Landing page, console shell and a key manager that keeps encrypted keyfiles in the browser.
- Authority inspector: follows owners, proxy admins, AccessControl admins, Safes and timelocks down to the keys at the bottom and marks exposed ECDSA keys. Reports are stored and shareable.
- Public JSON endpoints for health, network status and inspections, with per-IP rate limits.
- A public, read-only MCP server over streamable HTTP for AI agents.
- This documentation, the agents page, `llms.txt`, and a public status page with uptime probes.

### HEY Research Lab

- Mainnet authority reports show HEY Research Lab's builder record for the inspected contract (status, Verified Builder, latest meaningful ship, ships in 30 days), from HEY's public Partner Card. The evidence page shows Latch's own record once HEY publishes it. See [inspector](/docs/inspector#builder-record-from-hey).

### Token

- The LATCH token is an ERC-20 on Robinhood Chain mainnet at `0x06629946F09d1ccC242a45e15836376DD45607A0`, the only token that is ours. Nothing in Latch needs it; its one use on the site is the holder discount on paid [credits](/docs/credits), which stay off until a treasury address is configured.

## How entries are written

Each release will get a section with the date it was tagged and links to the deployed addresses and evidence for that release. Security fixes will credit the reporter if they want to be named; see [disclosure](/docs/disclosure).
