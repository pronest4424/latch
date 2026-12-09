---
title: Dev tools
description: Rebuild Latch digests, decode calldata and check signatures by hand, in the browser.
group: Console
order: 9
---
Dev tools at [/console/tools](/console/tools) are small utilities for people integrating Latch or checking a transaction before they sign or relay it. They run in your browser and only read from the chain.

## Digest calculator

Rebuild the digest an account or controller expects:

- **Account:** chain id, account address, nonce, deadline and the list of calls (target, value, data).
- **Controller:** chain id, controller address, nonce, action (queue or cancel) and either the op id or the target, value, data and salt it is hashed from.

The result is the 32-byte digest and its ten-word [fingerprint](/docs/digests-and-fingerprints). The encoding follows `docs/spec.md` and the shared code in `src/lib/latch/digest.ts`, the same code the CLI and the MCP server use, so the three always agree.

You can cross-check against the contract itself: accounts expose `executeDigest(calls, deadline)` and controllers expose `opDigest(action, opId)`, both computed at the current nonce.

## Calldata decoder

Paste calldata and the tool names the function and decodes its arguments. It knows the Latch entry points (`execute`, `queue`, `cancel`) and the self-call admin functions an account or controller only accepts from itself:

- `setDailyLimit`, `applyDailyLimit`, `cancelDailyLimit`
- `setGuardian`, `cancelRecovery`
- `rotateKey`, `rotateKeys` (hybrid)
- `setDelay` (controller)

It also recognises common calls you are likely to hand to a controller, such as `transferOwnership`, `grantRole`, `revokeRole`, `upgradeToAndCall` and ERC-20 `transfer` and `approve`. Read what a queued controller op will do before it runs.

## Signature check

Give a scheme, a public key, a 32-byte digest and a signature, and the tool tells you whether it verifies with the `latch/v1` context. This is the same check as `latchkit verify` and the `verify_signature` MCP tool.

## Same tools elsewhere

| Task | Console | CLI | MCP |
|---|---|---|---|
| Account digest | Digest calculator | `latchkit digest account` | `account_digest` |
| Controller digest | Digest calculator | `latchkit digest controller` | `controller_digest` |
| Fingerprint | Digest calculator | `latchkit fingerprint` | `fingerprint` |
| Verify | Signature check | `latchkit verify` | `verify_signature` |

See [latchkit](/docs/latchkit), [SDK](/docs/sdk) and [MCP](/docs/mcp).
