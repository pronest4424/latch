---
title: Hybrid accounts
description: Accounts that need both a lattice signature and a hash-based signature, so one broken scheme is not enough.
group: Concepts
order: 4
---
A hybrid account works like a [post-quantum account](/docs/accounts), with one difference: every operation needs two
signatures over the same digest, one ML-DSA-44 (FIPS 204) and one SLH-DSA-SHA2-128s (FIPS 205).

## Why two schemes

ML-DSA's security rests on hard problems over module lattices. SLH-DSA's rests only on the hash function it is built
from. These are unrelated assumptions. If a new attack, quantum or classical, broke one family, an attacker would
still need to forge the other signature. For a treasury that should stay put for years, that margin can be worth the
extra cost.

The cost is real. An SLH-DSA-SHA2-128s signature is 7856 bytes against ML-DSA-44's 2420, so each `execute` carries
over 10 KB of signatures, and the account runs two verifiers. Measured gas:

```embed gas
```

## How it differs

| | Account | Hybrid account |
|---|---|---|
| Execute | `execute(calls, deadline, sig)` | `execute(calls, deadline, mldsaSig, slhSig)` |
| Keys | ML-DSA-44 public key | ML-DSA-44 public key and a 32-byte SLH-DSA public key |
| ERC-1271 `sig` | the ML-DSA signature | `abi.encode(bytes mldsaSig, bytes slhSig)` |
| Key rotation | `rotateKey(newPk)` | `rotateKeys(newMldsaPk, newSlhPk)`, both at once |
| Recovery proposal | one new key | both new keys |
| `latchKind()` | `keccak256("latch.account.v1")` | `keccak256("latch.hybrid.v1")` |

Both signatures cover the identical [account digest](/docs/digests-and-fingerprints), with the same `latch/v1`
context. If either fails to verify, the account reverts with `InvalidSignature`. The daily ETH limit and guardian
recovery behave exactly as in the plain account; see [recovery and limits](/docs/recovery-and-limits).

## Handling two keys

You hold two keyfiles, one per scheme. Keep them apart if you can: on different devices, or with different people.
The point of the hybrid design is lost if both keys sit in one place behind one password.

To sign an operation, compute the digest once, check its ten-word fingerprint, then sign it with each key:

```bash
npx tsx cli/latchkit.ts sign mldsa.latchkey.json 0x<digest> --out mldsa.sig
npx tsx cli/latchkit.ts sign slh.latchkey.json 0x<digest> --out slh.sig
npx tsx cli/latchkit.ts calldata hybrid --calls calls.json --deadline <unix> \
  --sig mldsa.sig --slh-sig slh.sig
```

SLH-DSA signing is noticeably slower than ML-DSA signing, in the browser and on the command line. That is expected.

## Deploying

`LatchHybridFactory` creates hybrid accounts with CREATE2. The address binds both public keys plus the guardian, delay,
limit and salt, and `predict` returns it before you deploy. See [factories](/docs/factories) and
[LatchHybridAccount](/docs/latch-hybrid-account).
