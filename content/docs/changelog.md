---
title: Changelog
description: What changed in each Latch release, with the date it was tagged and the deployments it shipped with.
group: Project
order: 2
---
Each release is a tag in the [source repository](https://github.com/pronest4424/latch/releases). Latch is pre-1.0: names, interfaces and formats can still change between releases. Live gas figures and test results are on the [evidence](/docs/evidence) page.

## Unreleased

Not audited. The new contracts are deployed on mainnet and testnet; the v1 contracts on both networks are unchanged.

### ZK account (mainnet)

- `LatchZKAccount`: the same account, with a second way to authorise an operation. Instead of the ML-DSA-44 signature, the relayer can send a 356-byte SP1 Groth16 proof that the signature verified (`executeWithProof`). On mainnet, a 0.00005 ETH transfer cost 301,654 gas with a proof against 2,572,673 with the signature (8.5x). The signature path always stays available, so the account never depends on a prover. Proofs can be switched off by the owner, or by the guardian (off only). Factory `0x438c160C67875547cD40D7dc89db1Fe351d51a22`, Sourcify-verified. Not audited: an [internal review](https://github.com/pronest4424/latch/blob/main/docs/audit/INTERNAL-REVIEW-ZK.md) fixed four findings before deployment. Not in the console yet.
- Proofs from the console (beta): a ZK account's page can sign an operation, have the Latch prover make the proof on GitHub Actions and send it from your wallet. Tested in production on mainnet: 49 minutes from request to proof, then `executeWithProof` for 285,078 gas.
- Making a proof takes about 35 minutes on a 4-core CI machine today, so the proof path suits operations that can wait. The guest uses SP1's Keccak precompile (44% fewer instructions) and is built reproducibly; its vkey is committed and checked by CI.

### Console and API

- [Watchtower](/docs/watchtower) at `/console/watchtower`: sign in with your wallet and get a signed webhook or Telegram alert when a Latch account, controller (v1 or v2) or Safe guard you watch emits an event. Webhooks must be public `https` hosts; each alert is signed over its timestamp and body with a secret shown once. Free, up to 10 subscriptions per wallet.
- [Migration plan](/docs/migration-plan) on every authority report for a contract: enter the new owner and get the exact handover calls (proxy admin, Ownable and Ownable2Step, AccessControl), who must send each one, and an advisory `eth_call` simulation. A step sent by a wallet key has a Send button for that connected wallet, and once it is confirmed, Re-inspect now reads the chain again for the report and badge (`POST /api/inspections` takes `fresh: true` to skip the one-minute reuse). The plan now treats a new owner as a Latch controller only when it is a proxy of an official Latch implementation, as the inspector does.
- Watchtower [test inbox](/docs/watchtower#test-inbox): a webhook URL on this site that shows each alert as it arrives, with its JSON. It stores an alert only when the signature matches one of your own subscriptions.
- [Authority badge](/docs/badge): `/badge/<address>.svg` shows what the latest report found (ECDSA keys in control, or post-quantum keys only) and the exposure score, with Markdown and HTML snippets on the report page. The report page previews that report's own badge (`?report=<id>`), so it matches the report even while the README image is still cached.
- Controllers: choose v1 or v2 (break-glass pause) when deploying (mainnet and testnet). A v2 controller's page shows its cold key and break-glass nonce, queues setting, rotating or turning off the cold key with the main key, and runs a break-glass pause signed by the cold keyfile. It only pauses; unpausing waits the full delay.
- New [Safe guard](/console/safe-guard) page: read a Safe's owners, modules and guard; deploy a LatchSafeGuard bound to it; get the `setGuard` call for the Safe app; co-sign a Safe transaction with the guard's ML-DSA-44 key, checked against the Safe's and the guard's own hashes; optionally execute it from the executor's wallet.
- Inspector: names LatchControllerV2 and whether its break-glass key is on. A Safe guarded by a genuine LatchSafeGuard with no modules counts as post-quantum: its ECDSA owners are no longer scored as paths to power. With modules enabled they still count, and the report says why.
- Inspector: a contract is only treated as a Latch account or controller when its code is a proxy of an official Latch implementation, and a Safe guard only when its code is the real LatchSafeGuard with the official verifier. Before, answering `latchKind()` was enough, so a look-alike contract could have shown as post-quantum (and earned a "post-quantum keys only" badge).
- Evidence: a "v2 end-to-end run" panel with the testnet transactions; both network tables list LatchControllerV2Factory and LatchBatchVerifier with their Sourcify links.
- Fix: the create forms could track and link a stale predicted address when the settings changed just before deploying.
- The credits panel shows, before you ask for a quote, whether your wallet's LATCH balance gives the holder rate (`GET /api/token-tier`).
- New API endpoints: `/api/watchtower/subscriptions` (GET, POST), `/api/watchtower/subscriptions/{id}` (PATCH, DELETE), `POST /api/watchtower/tick` (operator only, needs `WATCHTOWER_TICK_SECRET`), `POST /api/migration-plan`, `GET /api/token-tier`, `GET /badge/{address}.svg`.

### Deployments

- Robinhood Chain testnet (46630): `LatchControllerV2Factory` `0x0DAf6032027a1416E5E0d7f1A12711b064043BaD` (implementation `0x1aD286F7236638987945CA99764F622a2CCc71Ed`) and `LatchBatchVerifier` `0x67aBb552a6D05F74F80421Afd085feA11E1F2934`, all Sourcify-verified. An on-chain run created a v2 controller, installed a cold key through the queue and paused a demo contract with it, and installed a `LatchSafeGuard` on a fresh Safe v1.4.1 and moved ETH with an ML-DSA-44 co-signature; see the evidence page.
- Robinhood Chain mainnet (4663), deployed 2026-12-13: `LatchControllerV2Factory` `0x431144B4239D9469C546383727e2bde409566651` (implementation `0xb89b5873874021c567853f5217667d173794Dfe5`) and `LatchBatchVerifier` `0x964371285Cf299C1e07d79fb65555FCCB0FBdA61`, re-using the mainnet verifiers, all Sourcify-verified. 2,545,978 gas.

### Contracts

- `LatchControllerV2`: `LatchController` plus a cold ML-DSA-44 key that can call `pause()` on a protected contract without the timelock, and nothing else (no arguments, no value, single-use signatures with their own nonce). The cold key is off by default and is set, rotated or cleared with a queued `setColdKey`; the main key is refused as a cold key. Deployed through the new `LatchControllerV2Factory`. See [LatchControllerV2](/docs/latch-controller-v2).
- `LatchSafeGuard`: a Safe v1.3 / v1.4 transaction guard that requires an ML-DSA-44 co-signature, bound to the Safe transaction hash and the executor, on every Safe transaction. Tested against the real Safe v1.4.1 contracts on a Robinhood Chain testnet fork. See [LatchSafeGuard](/docs/latch-safe-guard).
- `LatchBatchVerifier`: checks several ML-DSA-44 or hybrid signatures in one call and stops at the first invalid one.
- `script/DeployV2.s.sol` deploys `LatchBatchVerifier` and `LatchControllerV2Factory` next to an existing deployment, re-using its verifiers.

### latchkit and SDK

- `latchkit digest break-glass` and `latchkit digest safe-guard` compute the new digests; `latchkit calldata set-cold-key`, `calldata break-glass` and `calldata safe-cosig` build what to relay. The SDK gains `breakGlassDigest`, `safeTxHash` (Safe's EIP-712 hash), `safeGuardDigest` and `safeGuardSuffix`, cross-checked against the forge fixtures and the real Safe v1.4.1.

### Tests and evidence

- Audit preparation (not an audit): `docs/audit/AUDIT-SCOPE.md` (scope frozen at code commit `524d677`, 1,953 SLOC), `docs/audit/THREAT-MODEL.md`, and `docs/audit/static-analysis-report.md` (Slither 0.11.6: 141 findings, Aderyn 0.6.8: 46 instances, each explained; none a bug, no code changed). `DEV-HANDOFF.md` lists the command behind every published number.
- Six Foundry invariant suites in `contracts/test/invariants/` (21 properties: relayer, replay across accounts, controllers and chains, break-glass, Safe guard, daily limit, hybrid). The deep run (256 runs x depth 64, `fail_on_revert`) made 98,304 calls with 0 reverts and every property held. 145 Foundry tests in total.
- `docs/eips/eip-mldsa44-precompile.md`: a discussion draft for an ML-DSA-44 precompile with a FIPS 204 context string on Robinhood Chain, following the encodings of Ethereum's draft EIP-8355 (which uses an empty context and so cannot verify Latch signatures). Not submitted, not endorsed.
- `research/zk-mldsa-groth16/` (research, not for mainnet): ML-DSA-44 verified inside SP1 and settled on-chain with a Groth16 proof. A real Latch signature was proved on GitHub Actions (23.6 min on 4 vCPU, 356-byte proof) and checked on Robinhood Chain testnet for 277,176 transaction gas, against 2,753,095 for Latch's Solidity `verifyExpanded` on the same signature (9.9x less) and 9,474,844 from the bare key (34.2x less). The trade-off is off-chain proving time and two more trust assumptions (SP1's circuit, the Groth16 setup). Verifier contracts on testnet are Sourcify-verified; see `research/zk-mldsa-groth16/BENCHMARK.md`.
- Both verifiers now run NIST's ACVP sigVer vectors for the way Latch signs (external interface, pure mode): 15 ML-DSA-44 and 14 SLH-DSA-SHA2-128s cases, every one matching NIST's expected result. `scripts/acvp-fetch.mjs` writes the fixtures from a pinned commit of `usnistgov/ACVP-Server`.
- `scripts/acvp-report.mjs` writes `src/data/acvp-report.json` (NIST's expected answer and the verifier's answer for each vector); `scripts/batch-gas.mjs` measures N separate verifications against one `verifyBatch` with `eth_estimateGas` on the deployed contracts (five signatures on mainnet: 0.44% saved; the gain is the early exit); `scripts/demo-proof.sh` prints the test summary and both. `scripts/demo/` holds the testnet demo scripts used for the recorded proofs (Safe guard refusal and pass, a controller queue).
- 138 Foundry tests (52 new), including end-to-end runs of the break-glass pause and the Safe guard with real `@noble/post-quantum` signatures. The evidence page lists the new suites, gas rows and contract sizes; the v1 gas figures and bytecode sizes are unchanged.

## 0.1.0 (2026-12-12)

The first release. Not audited.

### Deployments

- Robinhood Chain mainnet (4663), deployed 2026-12-10: `MLDSA44Verifier` `0xA6b0030835075dD4eCF864Cf0277Fc526d566eBF`, `SLHDSASha2128sVerifier` `0x07CC6Ab286E3408Cf65708ce218B4C6d7316BceE`, `LatchAccountFactory` `0x11fe155Bbf83558D4d198C5eB88fDA4644d4120e`, `LatchHybridFactory` `0xd8782178acC8607cE41BCD6731CfcA14cc60eEe6`, `LatchControllerFactory` `0x63fF4312D177E5417914C305f753f9F57ECa452c`.
- Robinhood Chain testnet (46630), deployed 2026-12-10: `MLDSA44Verifier` `0xca16192c151d59ad4388e5cb56F8B300F3132FBe`, `SLHDSASha2128sVerifier` `0xe8e72FED3e61E396B755F267d0E2Bc6170BBDeb6`, `LatchAccountFactory` `0x3EE9DCe4a2bc8f17Eea59c0132Abf74E349b8d4f`, `LatchHybridFactory` `0x527772B219FAeCA06bCe31bBDca05EADF126Ca53`, `LatchControllerFactory` `0x07A14638CC056DA59286802C5E35375faD7C64Ca`.
- All sixteen contracts on both networks (including the three implementations per network) are source-verified on Sourcify. A mainnet end-to-end run of 9 transactions created an account, a hybrid account and a 1-hour controller, paid with post-quantum signatures, and executed the queued operation after its delay; see [evidence](/docs/evidence).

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
- Source code released under the MIT licence, with CONTRIBUTING.md and a private security reporting policy (SECURITY.md).

### HEY Research Lab

- Mainnet authority reports show HEY Research Lab's builder record for the inspected contract (status, Verified Builder, latest meaningful ship, ships in 30 days), from HEY's public Partner Card. The evidence page shows Latch's own record once HEY publishes it. See [inspector](/docs/inspector#builder-record-from-hey).

### Token

- The LATCH token is an ERC-20 on Robinhood Chain mainnet at `0x06629946F09d1ccC242a45e15836376DD45607A0`, the only token that is ours. Nothing in Latch needs it; its one use on the site is the holder discount on paid [credits](/docs/credits), which stay off until a treasury address is configured.

## How entries are written

Each release gets a section with the date it was tagged and the deployed addresses and evidence for that release. Security fixes will credit the reporter if they want to be named; see [disclosure](/docs/disclosure).
