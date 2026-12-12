---
title: Roadmap
description: What we plan to work on next, in rough order, with no promised dates.
group: Project
order: 1
---
These are plans, not commitments. We list them so you know where the project is heading and what is missing today. Nothing here has a date, and items may change or be dropped as we learn more. What already exists is on the [changelog](/docs/changelog).

## Now: make the testnet release solid

- Publish deployments of the verifiers and the three factories on Robinhood Chain testnet, with the addresses read from the deployment file rather than typed by hand. The [contracts](/docs/contracts) page shows what is live.
- Publish measured gas for every operation and the full test results on the [evidence](/docs/evidence) page.
- Run the on-chain verifiers against the NIST test vectors and against signatures from more than one independent library, not only `@noble/post-quantum`.
- Finish the console flows for creating, funding and operating accounts and controllers, with every transaction simulated before a wallet sends it.

## Next: reduce cost and trust

- Lower verification gas. The ML-DSA verifier already reads a precomputed expanded key; we want to cut the remaining hashing and number-theoretic transform work further.
- Look at an ERC-4337 entry point path so a paymaster, rather than an ECDSA relayer wallet, can pay gas.
- Let a guardian be another Latch account, so recovery does not depend on an ECDSA wallet.
- Optional caps on ERC-20 transfers, alongside the existing native ETH limit.
- A delay option for key rotation on accounts, for people who prefer a waiting period over immediate rotation.

## Later: review and mainnet

- An independent security review of the contracts and verifiers. Until one happens, the project stays labelled as not audited.
- Mainnet deployments, only after the review and a period of testnet use.
- Larger parameter sets (for example ML-DSA-65) if users ask for a higher NIST security category and the gas cost is acceptable.

## Tools

- Publish `latchkit` and the SDK as installable packages with signed releases.
- Hardware and air-gapped signing: a way to sign a digest on a machine that never connects to the network, using the same ten-word fingerprint check.
- More MCP tools for agents that read account and controller state. The [MCP](/docs/mcp) page lists what exists now.

## What we will not do

- Hold your keys, sign for you, or run a custodial service.
- Make any part of Latch require the LATCH token, or make promises about its price. Keys, accounts, controllers, the inspector, the CLI and the MCP server stay free to use without it.
- Call anything "quantum-proof".

If something on this list matters to you, or something is missing, say so through the project's repository.
