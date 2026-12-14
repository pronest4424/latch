---
title: ML-DSA-44 verification precompile with a context string, for Robinhood Chain
description: A native FIPS 204 ML-DSA-44 verifier that also takes the FIPS 204 context string, compatible with EIP-8355's encodings
author: Latch (https://github.com/pronest4424/latch)
status: Draft (discussion document, not submitted)
type: Standards Track (chain-specific, RIP-style)
created: 2026-12-14
requires: EIP-8355 (draft) for encodings and conventions
---

## Abstract

This document proposes a precompiled contract on Robinhood Chain that verifies a FIPS 204 ML-DSA-44 signature over a
message **with a caller-supplied context string** (FIPS 204 `ML-DSA.Verify(pk, M, sig, ctx)`, pure mode). It follows
the encodings, output format and failure behaviour of the Ethereum draft EIP-8355 ("Precompiles for ML-DSA
Verification"), which fixes the context to the empty string. The only addition is the context. A contract that does not
need a context can call EIP-8355's `VERIFY_MLDSA44` instead, if Robinhood Chain adopts it.

The precompile address is **TBD, pending discussion with Robinhood Chain core developers.** This document does not
pick one.

## Motivation

Post-quantum signature verification in Solidity is expensive. Measured on Latch's verifiers (`forge test` execution gas,
excluding the 21,000 base cost and calldata; source `src/data/evidence.json` in the Latch repository):

| Operation | Gas |
|---|---:|
| `ecrecover` (precompile, for comparison) | 3,000 |
| ML-DSA-44 `verifyExpanded` (stored expanded key; what every Latch account uses) | 2,466,646 |
| ML-DSA-44 `verify` from the 1,312-byte public key | 9,326,301 |
| SLH-DSA-SHA2-128s `verify` | 1,031,920 |
| `LatchAccount.execute` (verify + ETH transfer + call) | 2,669,558 |
| `LatchHybridAccount.execute` (ML-DSA-44 + SLH-DSA) | 3,739,481 |
| `LatchController.queue` | 2,603,281 |

The pure-Solidity ML-DSA-44 verifier costs 2.47M gas per verification on the expanded-key path that every Latch account
uses; the bare-key path is 9.33M gas; `ecrecover` is 3,000 gas. Accounts also store a 15,424-byte expanded key once at
creation (about 11M gas) to reach the cheaper path. A native verifier priced like other precompiles would remove both
costs and the need to store expanded keys.

### Why a context string

FIPS 204 signs `M' = 0x00 || len(ctx) || ctx || M`. Protocols use the context to separate domains: every Latch signature
uses `ctx = "latch/v1"`, so a Latch signature can never be valid for another application that uses the same key with a
different context, and vice versa. EIP-8355 always uses the empty context, so it cannot verify any existing Latch
signature, nor any other signature made with a non-empty context, even though the key and signature encodings are the
same. A caller cannot work around this by putting the context into the message, because the precompile prepends
`0x00 || 0x00` itself.

## Specification

The key words MUST, SHOULD and MAY are to be read as in RFC 2119.

### Constants

| Name | Value |
|---|---|
| `VERIFY_MLDSA44_CTX` | TBD (Robinhood Chain core developers) |
| `PK_LEN` | 1312 |
| `SIG_LEN` | 2420 |
| `MAX_CTX_LEN` | 255 (FIPS 204 limit) |
| `BASE_GAS` | see "Gas" |
| `WORD_GAS` | 6 (per 32-byte word of context plus message, as in EIP-8355) |

### Input

One byte string, no ABI encoding:

| Offset | Length | Field |
|---:|---:|---|
| 0 | 1312 | `pk`: FIPS 204 `pkEncode(ρ, t1)` |
| 1312 | 2420 | `sig`: FIPS 204 `sigEncode(c̃, z, h)` |
| 3732 | 1 | `ctxLen`: 0 to 255 |
| 3733 | `ctxLen` | `ctx` |
| 3733 + `ctxLen` | rest | `M`: the message, any length including 0 |

The first 3,732 bytes are exactly EIP-8355's layout, so a client can share decoding with `VERIFY_MLDSA44`.
A Latch call is `pk || sig || 0x08 || "latch/v1" || digest32` (3,773 bytes).

### Output and failure behaviour

Exactly 32 bytes: `0x00…01` if `ML-DSA.Verify(pk, M, sig, ctx)` (FIPS 204, Algorithm 3, pure, no pre-hash) returns
true; `0x00…00` otherwise, including input shorter than 3,733 bytes, `ctxLen` larger than the bytes that follow,
malformed encodings, out-of-range coefficients, bad hint encoding and norm-bound failures. The precompile never
reverts on invalid input; only running out of gas ends the call abnormally (as in EIP-8355). Callers MUST check that the
returned data is 32 bytes long: empty returndata means the precompile is not active.

### Gas

`gas = BASE_GAS + WORD_GAS * ceil((len(input) - 3733) / 32)` for inputs of at least 3,733 bytes; `BASE_GAS` for shorter
inputs. Clients MUST charge the full amount before doing any verification work.

`BASE_GAS` is to be set from benchmarks of the client implementation against `ecrecover` on the same machine, the same
method EIP-8051 uses. Inputs to that decision, measured, not estimated:

- Latch's native benchmark (`research/zk-mldsa-groth16/BENCHMARK.md`, section 1.1): ML-DSA-44 verification
  (`fips204` 0.5.1) and secp256k1 public-key recovery (libsecp256k1 via the `secp256k1` 0.31.1 crate, the library most
  clients use for `ecrecover`) on one machine. The ratio, scaled to `ecrecover`'s 3,000 gas, gives a time-parity
  figure. See "Pricing inputs" below.
- EIP-8355 prices the same work (no context) at 6,500 gas base; the context adds at most 257 bytes to the hashed input,
  which the per-word term covers. Unless a benchmark of the actual client shows otherwise, `BASE_GAS` SHOULD equal
  EIP-8355's `VERIFY_MLDSA44` base, so both precompiles charge the same for the same work.

Where the cost goes (FIPS 204 Algorithm 8 for ML-DSA-44, k = 4, l = 4): `ExpandA` samples 16 polynomials with SHAKE128;
each needs 256 coefficients from 3-byte candidates accepted with probability 8380417 / 2^23 ≈ 0.999, about 769 bytes, so
5 squeezes of the 168-byte rate on average: about 80 Keccak-f[1600] permutations. Then `tr = H(pk)` (1,312 bytes at
the 136-byte rate: 10 permutations), `μ`, the challenge `SampleInBall` and the final `c̃` check (a few more), forward
NTTs of `z` (4), `c` (1) and `t1·2^d` (4), 4 inverse NTTs, and 16 + 4 pointwise products. Keccak dominates, as on the bare-key path of the
Solidity verifier.

### Pricing inputs

| Measurement | Value | Source |
|---|---:|---|
| Native ML-DSA-44 verify incl. public-key decode, median of 3 runs | 115.2 / 115.6 / 136.4 µs | `research/zk-mldsa-groth16/BENCHMARK.md` §1.1 (AMD Ryzen 7 5700U, release, single thread) |
| Native secp256k1 recover (libsecp256k1, incl. keccak), same runs | 68.1 / 76.2 / 77.9 µs | same |
| Ratio ML-DSA-44 / ecrecover | 1.52 to 1.75 | arithmetic on the rows above |
| Time parity at 3,000 gas per `ecrecover` | about 4,550 to 5,260 gas | arithmetic, not a gas measurement |
| EIP-8355 `VERIFY_MLDSA44` base | 6,500 | EIP-8355 (draft) |
| `bn256` pairing check (EIP-1108), for scale | 45,000 + 34,000 per pair | EIP-1108 |
| `P256VERIFY` (RIP-7212 / EIP-7951) | 3,450 (RIP-7212), 6,900 (EIP-7951) | RIP-7212, EIP-7951 |

The native numbers come from a laptop CPU with background load (absolute times moved up to 18% between runs). They
show the order of magnitude: ML-DSA-44 verification costs between one and two `ecrecover`s of CPU time, so EIP-8355's
6,500 gas base sits above time parity, as intended. A client implementation must be benchmarked on quiet, reference
hardware before `BASE_GAS` is fixed.

## Rationale

- **Follow EIP-8355, add only the context.** Two incompatible byte layouts for the same scheme would split tooling.
  The first 3,732 bytes are identical; a client can implement both precompiles with one decoder and one verifier.
- **Raw message, not a 32-byte digest.** Same reason as EIP-8355: the precompile computes `μ` itself, so it verifies
  standard FIPS 204 signatures over any message. Latch passes its 32-byte digest as the message.
- **Compressed public key.** 1,312 bytes per call instead of storing a 15,424-byte expanded key; expansion is priced
  into `BASE_GAS`.
- **Returns, never reverts.** Like `ecrecover` and EIP-8355. A verifier that reverts on malformed input lets an
  attacker turn a "false" into a failed transaction in contexts that try/catch differently.
- **A chain-specific address.** Robinhood Chain is an Arbitrum Orbit chain; chain-specific precompiles there are
  usually placed outside Ethereum's reserved range (RIP-7212's `P256VERIFY` uses `0x100`). The choice belongs to the
  chain's core developers.

## Backwards compatibility

No change to existing contracts. Latch contracts keep using the Solidity verifiers until they opt in:

1. Deploy `MLDSA44PrecompileAdapter` implementing Latch's `IMLDSA44Verifier`:
   `verify(pk, message, ctx, sig)` builds `pk || sig || uint8(ctx.length) || ctx || message`, `staticcall`s the
   precompile, and returns `true` only for 32 bytes equal to `1`. `verifyExpanded` cannot use the precompile (it takes
   the expanded key); new Latch versions would store the 1,312-byte key and call `verify`.
2. Accounts, controllers and the Safe guard deployed so far hold their verifier address as an immutable in the
   implementation; they cannot be switched in place. New implementations and factories that use the adapter would be
   deployed next to the old ones, and owners move by creating a new account or controller and handing authority over
   (the same path as any Latch migration). A controller cannot "swap its verifier" through a self-call in the current
   code; adding that would be a new contract version and would itself need review.
3. The adapter can fall back to the Solidity verifier when the precompile returns no data (not active), so the same
   contract works before and after activation.

## Test cases

- The 15 NIST ACVP ML-DSA-44 sigVer vectors in the group Latch's interface covers (external interface, pure, with
  context; `usnistgov/ACVP-Server` commit `c719d09b`, `tgId` 1): 3 valid, 12 invalid. The Latch Solidity verifier
  matches NIST's expected result on all 15 (`contracts/test/ACVP.t.sol`, `node scripts/acvp-report.mjs`). The ACVP
  set has 60 ML-DSA-44 sigVer cases in total; the other 45 are pre-hash, internal-interface and external-mu groups that
  this precompile does not cover.
- Latch's own signature fixtures with `ctx = "latch/v1"` (`contracts/test/fixtures/mldsa44.json`).
- EIP-8355's vectors, with `ctxLen = 0` (byte 3732 = 0x00), must give the same results here.
- Malformed inputs: length 0, 3,731, 3,732 (no `ctxLen` byte), `ctxLen` past the end, all return 32 zero bytes.

A release gate for any client implementation: identical results to the reference Solidity verifier over all of the
above.

## Reference implementation

- Solidity reference (pure EVM, the fallback): `contracts/src/verifiers/MLDSA44Verifier.sol` in
  https://github.com/pronest4424/latch. Not audited.
- Any FIPS 204 implementation that exposes the context parameter (for example the `fips204` Rust crate, or the NIST
  reference C code).

## Security considerations

- Deterministic rejection of malformed input, with no reverts; no early exit that depends on secret data (verification
  has no secrets, but timing should not depend on where the input is malformed in ways that matter for DoS pricing).
- Gas MUST cover the worst case: the longest valid context (255 bytes) and the slowest rejection path. Rejections are
  not cheaper than acceptances in price.
- Context strings are part of what the signer signed. A contract that verifies with the wrong context gets `0`, never a
  false accept.
- Formal equivalence testing against the Solidity reference over the full test set above, before activation.
- ML-DSA-44 is NIST category 2. Applications that need more margin should use EIP-8355's ML-DSA-65/87 (which today
  have no context variant; the same extension would apply).

## Status of this document

A discussion draft written by the Latch project. It is not an EIP number, not submitted, and not endorsed by Robinhood
or by Robinhood Chain's developers. Latch is not affiliated with Robinhood.

## References

- FIPS 204, Module-Lattice-Based Digital Signature Standard (NIST, 2024).
- EIP-8355, Precompiles for ML-DSA Verification (draft, 2026-07-30): https://eips.ethereum.org/EIPS/eip-8355
- EIP-8051, Precompile for ML-DSA signature verification (draft, 2025-10-15; covers ML-DSA-65 and -87):
  https://eips.ethereum.org/EIPS/eip-8051
- RIP-7212, Precompile for secp256r1 curve support: https://github.com/ethereum/RIPs/blob/master/RIPS/rip-7212.md
- EIP-7951, Precompile for secp256r1 curve support: https://eips.ethereum.org/EIPS/eip-7951
- EIP-1108, Reduce alt_bn128 precompile gas costs.
- NIST ACVP-Server: https://github.com/usnistgov/ACVP-Server
