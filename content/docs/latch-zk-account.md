---
title: LatchZKAccount (ZK proof path)
description: A Latch account that also accepts a zero-knowledge proof of its ML-DSA-44 signature, for about 8.5x less gas.
group: Contracts
order: 9
---
`LatchZKAccount` is [`LatchAccount`](/docs/latch-account) with a second way to authorise the same operation. You still
sign with your ML-DSA-44 key. The relayer can then send either the 2,420-byte signature, which the chain verifies in
Solidity, or a 356-byte SP1 Groth16 proof that this signature verified, which the chain checks for a fraction of the gas.

Status: live on Robinhood Chain mainnet. `LatchZKAccountFactory` is `0x438c160C67875547cD40D7dc89db1Fe351d51a22`
(implementation `0x0875E755576c527B59Ae71308e864dec39067D36`), its proof verifier `LatchMLDSAProofVerifier` is
`0x51ff6502B4eE36013808caD93A1855Ed21fE9F08`, and the SP1 verifier it is pinned to (`SP1VerifierGroth16` v6.1.0) is
`0x359654101a6ac2134CFFbbF110B930438a0DfBe8`, all source-verified on Sourcify. **Not audited**: an
[internal review](https://github.com/pronest4424/latch/blob/main/docs/audit/INTERNAL-REVIEW-ZK.md) found and fixed four
issues before deployment; an independent audit is next. Exact signatures live in `contracts/src/LatchZKAccount.sol`,
`contracts/src/LatchZKAccountFactory.sol` and `contracts/src/verifiers/LatchMLDSAProofVerifier.sol`.

## What it costs

The mainnet end-to-end run sent the same 0.00005 ETH from one account twice (both on the
[evidence](/console/evidence) page):

| Path | Gas | Calldata |
|---|---:|---:|
| `executeWithProof` (proof) | 301,654 | 708 bytes |
| `execute` (ML-DSA-44 signature checked on-chain) | 2,572,673 | 2,756 bytes |

That is 8.5x less gas for the whole transaction. The price is off-chain: the proof took about 36 minutes on a 4-core
CI machine. The proof path suits operations that can wait; the signature path is there for everything else.

## How it works

- Both paths sign the **same digest** as `LatchAccount` (account, chain, nonce, deadline, calls) and share one nonce.
  One signature can be sent either way, never both.
- The prover runs the Latch guest program in SP1: FIPS 204 ML-DSA-44 verify with the context `latch/v1`. The proof
  commits to `keccak256(public key)`, the digest and the result. On-chain, `LatchMLDSAProofVerifier` rebuilds those
  values from the account's key hash and the digest and accepts only a proof of a successful verification.
- The verifier only accepts proofs of exactly one program (its vkey,
  `0x004153242bc03f8df5344d334e58e45b5c78737d5d670caa2fd27cadc8f7dd0c`) and is pinned to SP1 v6.1.0. The guest is built
  reproducibly (Docker, locked dependencies), and CI checks that the build gives that vkey.
- Key rotation and guardian recovery work as in `LatchAccount`. A new key invalidates proofs made for the old one.

## The switch

| Who | Can |
|---|---|
| Owner (signed self-call) | Turn proofs on or off (`setProofsEnabled`). |
| Guardian | Only turn them off (`disableProofs`), for example after an SP1 flaw is reported. |

The signature path (`execute`) ignores the switch: the account never depends on a prover being up. In the
[console](/console/accounts) the account page has a **ZK proofs** tab with both buttons.

## Making a proof

### From the console

On a ZK account's page, the **ZK proofs** tab has a **Pay with a proof** panel (beta):

1. Build the calls and pick how long the request stays valid (6 hours to 7 days).
2. Sign with the account's key, as for any payment. Nothing is sent yet.
3. The Latch server checks the request against the chain (an official ZK account, proofs on, the digest at the
   current nonce, a valid ML-DSA-44 signature) and starts the prover, a GitHub Actions workflow
   (`.github/workflows/zk-account-proof.yml`) that builds the pinned guest and checks its vkey first.
4. About 40 minutes later the proof comes back. The server keeps it only if the account's own proof verifier accepts it
   on-chain. The page then offers **Send with proof**: your wallet relays `executeWithProof` and pays the gas.

Things to know:

- The prover runs in public CI, so the signed operation is public while it is proved. Anyone who sees it can only run
  exactly that operation (with the signature, at the full price), never anything else.
- Do not sign another operation for the account until this one has run: the nonce would move and the proof would no
  longer match.
- One proof is made at a time, with a daily limit per server. If the prover is busy, try again later; the signature
  path always works.

### By hand

The workflow in the repository (`.github/workflows/zk-mldsa-proof.yml`) proves a JSON file with the public key, the
digest and the signature:

1. Sign the operation's digest (`executeDigest(calls, deadline)`) with the account's ML-DSA-44 key, context `latch/v1`.
   Pick a deadline that leaves room for proving.
2. Run the workflow with `stage=groth16` and the input file. It rebuilds the guest, checks the vkey, and writes the
   proof.
3. Check the proof with an `eth_call` to `verifyProof(keyHash, digest, proof)` on the account's proof verifier, then
   send `executeWithProof(calls, deadline, proof)` from any wallet.

`scripts/e2e-zk.ts` does steps 1 and 3 and is what made the mainnet run; `DEV-HANDOFF.md` lists the commands.
`-f prover=network` uses the Succinct Prover Network instead of the CI machine (needs a funded requester key).

## What it adds to trust

On top of ML-DSA-44 itself, an account with proofs on trusts the soundness of SP1, the Groth16 setup of its wrap
circuit, the pinned `SP1VerifierGroth16` contract and the guest program with its dependencies. If any of these failed,
a forged proof could authorise an operation; that is why proofs are opt-in per account, the guardian can switch them
off, and the daily ETH limit still applies. See the [threat model](https://github.com/pronest4424/latch/blob/main/docs/audit/THREAT-MODEL.md).

## ERC-1271

`isValidSignature(hash, sig)` treats a `sig` of exactly 2,420 bytes as an ML-DSA-44 signature and anything else as a
proof (only while proofs are on). Several byte strings can be valid for one hash, so an app must not use the
signature bytes as a replay key.
