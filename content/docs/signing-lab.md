---
title: Signing lab
description: Make a throwaway post-quantum key, sign a real Latch digest, then change one field or one bit and watch verification fail.
group: Console
order: 8
---
The signing lab at [/console/signing-lab](/console/signing-lab) shows what a Latch signature covers, by letting you break one. Everything runs in your browser tab; keys made here live in memory only and are gone when you reload. The only network call is an optional read-only check against a deployed verifier.

## 1. Generate a key

Pick a scheme. ML-DSA-44 (FIPS 204) and SLH-DSA-SHA2-128s (FIPS 205) are the two schemes Latch contracts verify. ML-DSA-65 and ML-DSA-87 are there for comparison only: no Latch contract checks them. The lab shows the public key, secret key and signature sizes and the NIST security category of each.

Key generation and signing run in a Web Worker, so the page stays responsive while SLH-DSA works.

## 2. Describe the operation

Choose an account operation or a controller operation and fill in the fields: chain id, contract address, nonce, and either a deadline and a list of calls (account) or an action, target, value, data and salt (controller). The lab computes the 32-byte digest exactly as the contract will on-chain, following [digests and fingerprints](/docs/digests-and-fingerprints).

## 3. Sign

The lab signs the digest in FIPS pure mode with the context string `latch/v1`. You can copy the signature.

## 4. Verify and try to break it

- **Verify as is.** The signature checks out.
- **Change one field.** Pick a field: value, nonce, chain id, target, data, and deadline (account) or action (controller). The lab changes it by the smallest possible amount, recomputes the digest and checks the same signature. It fails, because the signature covers every field.
- **Flip one bit.** Choose a byte of the signature with the slider and flip its lowest bit. Verification fails.
- **On-chain.** If the verifier for your scheme is deployed on the network chosen in the header, the lab calls its `verify` function with `eth_call`, once as signed and once with the flipped byte. Nothing is sent and no gas is paid. If it is not deployed on that network, the check is switched off and the page says so.

Every check lands in the verification log with what was expected, what came back and how long it took.

## What this shows

A Latch contract checks a signature over a digest that binds the chain, the contract, the nonce, the deadline and every call. A signature cannot be replayed on another chain or another account, reused after the nonce moves, or stretched to cover a different call. See [keys and signatures](/docs/keys-and-signatures) for the schemes and [verifiers](/docs/verifiers) for the on-chain side.
