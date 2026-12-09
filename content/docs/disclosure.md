---
title: Responsible disclosure
description: How to report a security problem in the Latch contracts, verifiers, site, CLI or MCP server without putting users at risk.
group: Security
order: 3
---
If you find a way to forge a signature, bypass a limit or timelock, take over an account, or read something you should not, please tell us privately before anyone else. Latch is not audited, and reports from careful readers are one of the few ways problems get found before they cost someone money.

## What to report

- A signature that the on-chain ML-DSA-44 or SLH-DSA-SHA2-128s verifier accepts but the FIPS 204 or FIPS 205 reference rejects, or the other way round.
- A way to run calls through an account without a valid signature, to replay a signature, or to reuse a nonce.
- A way around the daily ETH limit, the one-day raise delay, the guardian recovery delay or the owner's veto.
- A way to run a controller op before its eta, after its grace window, twice, or after it was cancelled.
- A factory that deploys an account or controller at a predicted address with a different key or settings.
- Anything in the site, CLI or keyfile format that exposes a secret key, a seed or a password, or that signs something other than what the fingerprint shows.
- Server problems: injection, reading other browsers' workspaces, bypassing rate limits at scale.

Out of scope: the security of ML-DSA or SLH-DSA themselves, Robinhood Chain's own infrastructure, public RPC providers, and denial of service by sending large amounts of traffic.

## How to report

Use a private channel on the project's source repository. If this site was built with a repository link, it appears in the footer under "Source code"; use that repository's private security advisory feature if it offers one. If it does not, open an issue that says only that you have a security report and asks for a private contact. Do not put details in the issue.

Please include:

- What you found and why it matters, in a few sentences.
- The contract, file or route involved, and the commit or deployed address if you know it.
- Steps or a test that shows the problem. A Foundry test against the contracts in `contracts/` is ideal.
- Whether you have shared it with anyone else.

## What we ask

- Do not post exploit details, proof-of-concept code or affected addresses in public until a fix is out and users have had time to move.
- Test on testnet or a local fork. Do not move funds that are not yours.
- Give us a reasonable chance to respond before you go public.

## What you can expect

We will confirm that we received the report, work with you on the details, and credit you in the [changelog](/docs/changelog) if you want to be named. There is no bug bounty and no token, so there is nothing to pay out; we will not pretend otherwise.

Deployed contracts cannot be patched in place. A fix means new contracts and a migration, which takes time. Read the [limitations](/docs/limitations) page for the risks we already know about.
