# Security policy

Latch is **not audited**. The verifiers are new, hand-written cryptographic code. Reports from careful readers are one
of the few ways problems get found before they cost someone money.

## Reporting

Report privately through this repository's **Security → Report a vulnerability** (GitHub private security advisory).
Do not open a public issue, pull request or discussion with details.

Useful reports include:

- a way to forge or replay a signature, or make a verifier accept an invalid one (or reject a valid one);
- a bypass of the daily limit, the controller timelock, guardian recovery or the owner veto;
- a digest mismatch between the SDK, the CLI and the contracts;
- anything that leaks a key or keyfile from the browser or `latchkit`, or lets the server act for a user.

Include the commit or deployed address, the network, and steps or a test that reproduce it.

## What to expect

We confirm receipt, work with you on a fix and a disclosure date, and credit you in the changelog if you want to be
named. There is no bug bounty.

The full policy is on the site at `/docs/disclosure`.

## Scope

The contracts in `contracts/src`, the SDK in `src/lib/latch`, the CLI in `cli/`, the site and its API, and the MCP
server. Robinhood Chain itself (sequencer, bridge, settlement) and third-party wallets are out of scope.
