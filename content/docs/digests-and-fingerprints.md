---
title: Digests and fingerprints
description: The exact 32-byte digests Latch contracts sign, and the ten-word fingerprint people compare before signing.
group: Concepts
order: 2
---
A Latch signature never covers a raw transaction. It covers a 32-byte digest that names the chain, the contract, a
nonce and exactly what will run. The site, `latchkit`, the MCP server and the contracts all compute the same digests
(`src/lib/latch/digest.ts` off-chain). The definitions below come from `docs/spec.md`.

## Account operations

For `LatchAccount` and `LatchHybridAccount`:

```sol
struct Call { address target; uint256 value; bytes data; }

callsHash = keccak256(abi.encode(calls));          // Call[]
digest    = keccak256(abi.encode(
    keccak256("latch.account.v1"),                 // TAG_ACCOUNT
    block.chainid,
    address(account),
    nonce,                                         // sequential, starts at 0
    deadline,                                      // uint64 unix seconds
    callsHash
));
```

What each field buys you:

- **chain id and account address**: a signature cannot be replayed on another network or another account.
- **nonce**: each signature runs once. The account increments it before running the calls.
- **deadline**: a signature you hand to a relayer goes stale; after the deadline `execute` reverts with
  `Expired(deadline)`.
- **calls hash**: every target, value and byte of calldata is covered, in order.

The account also exposes `executeDigest(calls, deadline)`, which returns the digest at its current nonce, so you can
check your own computation against the chain.

## ERC-1271 messages

To sign an off-chain message hash for a dapp, the account uses a separate tag so the signature can never be turned
into an `execute`:

```sol
digest = keccak256(abi.encode(keccak256("latch.erc1271.v1"), block.chainid, address(account), hash));
```

`isValidSignature(hash, sig)` returns `0x1626ba7e` when it verifies. The contract exposes `erc1271Digest(hash)`.

## Controller operations

```sol
opId   = keccak256(abi.encode(target, value, keccak256(data), salt));
digest = keccak256(abi.encode(
    keccak256("latch.controller.v1"),              // TAG_CONTROLLER
    block.chainid,
    address(controller),
    nonce,                                         // used by queue and by cancel
    action,                                        // uint8: 1 = queue, 2 = cancel
    opId
));
```

The controller exposes `hashOp(...)` and `opDigest(action, opId)`. See [controllers](/docs/controllers).

## The ten-word fingerprint

Comparing 64 hex characters by eye is error-prone, so every tool shows a fingerprint: the first 110 bits of the
digest split into ten 11-bit numbers, each looked up in the BIP-39 English word list.

```bash
npx tsx cli/latchkit.ts fingerprint 0x<digest>
```

Use it whenever the place you build an operation and the place you sign it are different: a laptop and an offline
machine, the console and the CLI, an agent's proposal and your own check. If the ten words match on both screens, you
are signing the same digest. `latchkit sign` prints the words and asks you to confirm before it asks for your
password.

The fingerprint is a check for people, not a security boundary: the contract verifies the full digest. Finding a
different digest with the same ten words would take on the order of 2^110 hash attempts.

## Computing digests yourself

- Console: [Dev tools](/docs/dev-tools) and the [signing lab](/docs/signing-lab).
- CLI: `latchkit digest account|controller|erc1271`.
- MCP: the `account_digest`, `controller_digest` and `fingerprint` tools.
- TypeScript: `accountDigest`, `controllerDigest`, `erc1271Digest` and `fingerprint` in the [SDK](/docs/sdk).
