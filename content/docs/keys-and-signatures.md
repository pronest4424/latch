---
title: Keys and signatures
description: The two post-quantum signature schemes Latch uses, their sizes, the context string and how keys are stored.
group: Concepts
order: 1
---
Latch uses two signature schemes standardised by NIST in August 2024. Both are checked on-chain by Solidity verifiers
that implement the standards in full, so a signature made by the off-chain library verifies on-chain byte for byte.

## The schemes

| | ML-DSA-44 | SLH-DSA-SHA2-128s |
|---|---|---|
| Standard | [FIPS 204](https://csrc.nist.gov/pubs/fips/204/final) | [FIPS 205](https://csrc.nist.gov/pubs/fips/205/final) |
| Family | Module lattice | Stateless hash-based (SHA-256) |
| Public key | 1312 bytes | 32 bytes |
| Signature | 2420 bytes | 7856 bytes |
| Seed in the keyfile | 32 bytes | 48 bytes |
| Used by | every account and controller | hybrid accounts, as the second signature |

ML-DSA is the workhorse, with a signature about a third the size of SLH-DSA's. SLH-DSA rests only on the security of
a hash function, a very different assumption from lattices, which is why the [hybrid account](/docs/hybrid-accounts)
asks for both. Both are far larger than a 65-byte ECDSA signature, and they are checked in contract code rather than
a precompile, so they cost more gas. Measured figures live on the [evidence](/docs/evidence) page:

```embed gas
```

The off-chain library is `@noble/post-quantum` (`ml_dsa44`, `slh_dsa_sha2_128s`), wrapped in `src/lib/latch/pq.ts`.

## Pure mode with a context string

Both standards allow a context string that is mixed into what is signed. Every Latch signature uses the 8-byte ASCII
context `latch/v1`, in pure mode, so the signed message is:

```text
M' = 0x00 || len(ctx) || ctx || M
```

where `M` is always a 32-byte [operation digest](/docs/digests-and-fingerprints), as raw bytes. Signatures made for
other applications, or with an empty context, fail against a Latch contract even when the key is the same.

```ts
import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";
const ctx = new TextEncoder().encode("latch/v1");
const sig = ml_dsa44.sign(digest, secretKey, { context: ctx });
ml_dsa44.verify(sig, digest, publicKey, { context: ctx }); // true
```

## Key ids

A key's id is `keccak256(publicKey)`. Contracts expose it as `keyHash()`, keyfiles store it as `keyId`, and the
factories mix it into every CREATE2 salt so an address is bound to its key.

## How keys are stored

Latch never holds your key. Keys live in one of two places, in the same `latchkey/v1` format:

- the console's [Keys](/console/keys) page, encrypted in your browser's storage, and
- a file written by [latchkit](/docs/latchkit).

The file holds the seed only, never the expanded secret key. The seed is encrypted with AES-256-GCM under a key
derived from your password with scrypt (N = 131072, r = 8, p = 1). The scheme and public key are bound to the
ciphertext as associated data, so a file whose public key was swapped fails to open. Passwords must be at least 12
characters. See [keyfile format](/docs/keyfile-format).

## What stays ECDSA

Robinhood Chain transactions are still sent by ordinary ECDSA wallets. In Latch that wallet is only a relayer: it pays
gas and cannot change what a signed operation does. If a quantum attacker took the relayer's key, they could spend its
gas money, not your account's funds.
