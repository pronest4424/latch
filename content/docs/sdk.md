---
title: SDK
description: The TypeScript modules that build Latch digests, make and use post-quantum keys, encode calldata and describe the chains.
group: Tools
order: 2
---
The Latch SDK is a small set of TypeScript modules in `src/lib/latch`. The site, the [latchkit CLI](/docs/latchkit)
and the [MCP server](/docs/mcp) all import them, so a digest computed in one place is byte for byte the digest
computed in the others. They run in Node and in the browser.

The SDK is not published to npm yet. Use it from a checkout of the repository, or copy the folder into your project;
it depends on `viem`, `@noble/post-quantum`, `@noble/hashes` and `@scure/bip39`.

## Modules

| File | What it gives you |
|---|---|
| `digest.ts` | Domain tags, the context string, every digest from the spec, the ten-word fingerprint |
| `pq.ts` | Key generation, signing and verification for both schemes, with the Latch context |
| `keyfile.ts` | Encrypted `latchkey/v1` keyfiles |
| `abi.ts` | ABIs for the account, hybrid account and controller, and calldata encoders |
| `chains.ts` | Robinhood Chain mainnet and testnet definitions for viem, RPC and explorer helpers |

## Digests

```ts
import { accountDigest, controllerDigest, erc1271Digest, opId, fingerprint, ACTION } from "@/lib/latch/digest";

const digest = accountDigest({
  chainId: 46630,
  account: "0x...",
  nonce: 0n,
  deadline: BigInt(Math.floor(Date.now() / 1000) + 3600),
  calls: [{ target: "0x...", value: 10n ** 16n, data: "0x" }],
});

const id = opId({ target: "0x...", value: 0n, data: "0x...", salt: "0x..." });
const qd = controllerDigest({ chainId: 46630, controller: "0x...", nonce: 3n, action: ACTION.QUEUE, opId: id });

console.log(fingerprint(digest)); // ten BIP-39 words
```

Also exported: `CONTEXT` (`"latch/v1"`), `CONTEXT_BYTES`, `TAG_ACCOUNT`, `TAG_CONTROLLER`, `TAG_1271`,
`callsHash(calls)` and the `Call` type. `fingerprint` takes a 32-byte digest as hex or bytes and throws on anything
else.

## Keys and signatures

```ts
import { keygen, signDigest, verifyDigest, keyId, SCHEMES } from "@/lib/latch/pq";
import { randomSeed } from "@/lib/latch/keyfile";

const { publicKey, secretKey } = keygen("ml-dsa-44", randomSeed("ml-dsa-44"));
const sig = signDigest("ml-dsa-44", digest, secretKey); // hex
const ok = verifyDigest("ml-dsa-44", digest, sig, publicKey); // true
```

- `keygen(scheme, seed)` is deterministic: the seed is 32 bytes for `ml-dsa-44` and 48 bytes for
  `slh-dsa-sha2-128s`. It returns the public key, secret key and `keyId` (keccak256 of the public key).
- `signDigest` only signs 32-byte messages and always uses the `latch/v1` context, in FIPS pure mode.
- `verifyDigest` returns `false` instead of throwing on malformed input. An optional fifth argument changes the
  context, for checking signatures made outside Latch.
- `SCHEMES` lists each scheme's label, standard, seed, key and signature sizes.

## Keyfiles

```ts
import { createKeyfile, unlockKeyfile, parseKeyfile } from "@/lib/latch/keyfile";

const kf = await createKeyfile("ml-dsa-44", "a long passphrase", { label: "treasury" });
const { secretKey } = await unlockKeyfile(parseKeyfile(JSON.stringify(kf)), "a long passphrase");
```

`createKeyfile` refuses passwords shorter than `MIN_PASSWORD` (12). `unlockKeyfile` throws on a wrong password or a
changed file, and checks that the decrypted seed still produces the stored public key. See
[Keyfile format](/docs/keyfile-format).

## Calldata

```ts
import { encodeAccountExecute, encodeHybridExecute, encodeControllerQueue, encodeControllerCancel } from "@/lib/latch/abi";

const data = encodeAccountExecute(calls, deadline, sig);
```

`accountAbi`, `hybridAbi` and `controllerAbi` are hand-written `as const` ABIs for viem. They cover the functions the
site uses; the full interfaces are in `contracts/src`. When in doubt, the contracts win.

## Chains

```ts
import { CHAINS, rpcUrl, explorer } from "@/lib/latch/chains";

CHAINS.testnet.id;                        // 46630
rpcUrl("mainnet");                        // RH_MAINNET_RPC, or the default public RPC
explorer("testnet", "address", "0x...");  // explorer link
```

`rhMainnet` (chain id 4663) and `rhTestnet` (chain id 46630) are viem chain objects you can pass to
`createPublicClient` or a wallet client.

## Relaying

The SDK never sends transactions. Send the calldata with whatever wallet or library you already use; the sender only
pays gas. Simulate first: a wrong nonce, an expired deadline or a bad signature shows up as a revert (`InvalidSignature`,
`Expired`) before you pay for it.
