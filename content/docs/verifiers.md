---
title: Verifiers
description: The two stateless Solidity verifiers that check ML-DSA-44 and SLH-DSA-SHA2-128s signatures on-chain.
group: Contracts
order: 6
---
Latch checks post-quantum signatures in ordinary contract code, because the EVM has no precompile for them. Two
contracts do this: `MLDSA44Verifier` (NIST FIPS 204) and `SLHDSASha2128sVerifier` (NIST FIPS 205). Both were written
from the FIPS texts of August 2024, have no storage and no owner, and are shared by every account and controller.

Exact signatures live in `contracts/src/verifiers/MLDSA44Verifier.sol` and
`contracts/src/verifiers/SLHDSASha2128sVerifier.sol`; the interfaces are in `contracts/src/interfaces/IVerifiers.sol`.

## Interface

```sol
interface IMLDSA44Verifier {
    function verify(bytes calldata pk, bytes calldata message, bytes calldata ctx, bytes calldata sig)
        external view returns (bool);
    function verifyExpanded(bytes calldata ek, bytes calldata message, bytes calldata ctx, bytes calldata sig)
        external view returns (bool);
    function expandKey(bytes calldata pk) external view returns (bytes memory);
}

interface ISLHDSAVerifier {
    function verify(bytes calldata pk, bytes calldata message, bytes calldata ctx, bytes calldata sig)
        external view returns (bool);
}
```

Both implement pure mode with a context string: the signed message is `0x00 || len(ctx) || ctx || message`. Latch
always passes the 32-byte digest as `message` and `latch/v1` as `ctx`, but the verifiers accept any message and any
context up to 255 bytes.

## Sizes

| Scheme | Public key | Signature | Extra |
|---|---|---|---|
| ML-DSA-44 | 1312 bytes | 2420 bytes | expanded key 15424 bytes |
| SLH-DSA-SHA2-128s | 32 bytes | 7856 bytes | none |

The constants `PUBLIC_KEY_LENGTH`, `SIGNATURE_LENGTH` and (on ML-DSA) `EXPANDED_KEY_LENGTH` are public on each
contract.

## Bad input returns false

Wrong lengths, a context longer than 255 bytes, a malformed hint encoding or out-of-range values make `verify` and
`verifyExpanded` return `false`. They do not revert on input, so a caller can treat the result as a plain yes or no.
The one exception is `expandKey`, which reverts with `InvalidPublicKeyLength()` on a key that is not 1312 bytes.

## The expanded key

Most of the cost of checking an ML-DSA signature is rebuilding the public matrix from the key (ExpandA, about 80
Keccak permutations) and hashing the key. Neither depends on the signature, so they can be done once.
`expandKey(pk)` returns `tr || A-hat || NTT(t1 * 2^13)` (15424 bytes), and `verifyExpanded(ek, ...)` uses it to skip
that work. The result is identical to `verify`.

Latch contracts call `expandKey` when a key is set and store the key and the expanded key in one SSTORE2 code blob
(see `contracts/src/LatchMLDSAKey.sol`). Only pass an expanded key to `verifyExpanded` that you computed yourself from a
trusted public key: the verifier cannot tell a forged one apart.

## How they are built

- ML-DSA: Keccak-f[1600], SHAKE128 and SHAKE256 are written in Yul, because the `KECCAK256` opcode only offers
  Keccak-256 padding. The whole check runs in one assembly block with a fixed memory map.
- SLH-DSA: the SHA2 parameter set uses SHA-256, which the EVM offers as the precompile at address `0x02`. The
  parameters are n = 16, h = 63, d = 7, h' = 9, a = 12, k = 14, lg_w = 4, m = 30.

## Byte-for-byte agreement

The off-chain side uses `@noble/post-quantum` (`ml_dsa44`, `slh_dsa_sha2_128s`). A signature made by that library
must verify on-chain, and changing any byte of the key, message, context or signature must make it fail. The test
suites check this with fixtures in `contracts/test/fixtures`.

## NIST ACVP test vectors

Both verifiers also pass NIST's own sigVer vectors from the ACVP server (github.com/usnistgov/ACVP-Server) for the
way Latch signs: the external interface in pure mode, with a context string.

| Parameter set | Cases | Valid | Invalid (modified z, hint, commitment, message, R, SIGFORS, SIGHT, too short, too long) |
|---|---|---|---|
| ML-DSA-44 (FIPS 204) | 15 | 3 | 12 |
| SLH-DSA-SHA2-128s (FIPS 205) | 14 | 2 | 12 |

Every case gives exactly NIST's expected result, and for ML-DSA the expanded-key path agrees with the plain one.
Messages go up to 8,192 bytes and contexts up to 255 bytes. The ACVP groups for the internal interface, pre-hash
(HashML-DSA, HashSLH-DSA) and external mu test other entry points that Latch does not expose, so they are not run.
Passing test vectors is a correctness check, not a CAVP or CMVP validation.

`node scripts/acvp-fetch.mjs` writes the fixtures from a pinned commit of the NIST repository (the commit is recorded
in each file); `cd contracts && forge test --mc ACVP -vv` runs them, and `node scripts/acvp-report.mjs` runs them and
writes `src/data/acvp-report.json` with NIST's expected answer and the verifier's answer for every vector.

```embed tests
```

## Checking several signatures at once

`LatchBatchVerifier` (`contracts/src/LatchBatchVerifier.sol`) is a small stateless helper on top of the two verifiers,
for off-chain tools and contracts that need to check more than one Latch signature in a call:

```sol
function verifyBatch(Entry[] calldata entries) external view returns (bool);              // ML-DSA-44
function verifyHybrid(HybridEntry calldata entry) external view returns (bool);           // ML-DSA-44 + SLH-DSA
function verifyHybridBatch(HybridEntry[] calldata entries) external view returns (bool);
```

Every entry uses the context `latch/v1`. It stops at the first invalid signature, and a hybrid entry skips SLH-DSA
when ML-DSA already failed; that early exit is the saving. A batch of valid signatures costs about the same as
checking them one by one, because each entry is still a full verification. Measured on mainnet with
`eth_estimateGas` (`node scripts/batch-gas.mjs`, 2026-12-13): five ML-DSA-44 signatures with expanded keys cost
14,196,423 gas as five transactions and 14,133,818 gas as one `verifyBatch`, a saving of 0.44% (the per-transaction
overhead). With the first entry invalid, `verifyBatch` costs 3,957,061 gas: it stops after one check. On mainnet at
`0x964371285Cf299C1e07d79fb65555FCCB0FBdA61`, on testnet at `0x67aBb552a6D05F74F80421Afd085feA11E1F2934`.

## Gas

```embed gas
```

## Deployed verifiers

```embed contracts
```

These are new implementations of new standards and have not been audited. See [Limitations](/docs/limitations).
