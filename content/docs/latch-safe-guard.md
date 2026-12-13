---
title: LatchSafeGuard
description: A Safe transaction guard that requires an ML-DSA-44 co-signature next to the owners' ECDSA signatures.
group: Contracts
order: 8
---
`LatchSafeGuard` adds a post-quantum key to an existing Safe (Gnosis Safe v1.3 or v1.4) without moving the funds.
Once it is installed with `setGuard`, every Safe transaction needs the usual owner threshold and one valid
ML-DSA-44 signature over the same transaction. Someone who recovers the owners' ECDSA keys, today or with a future
quantum computer, still cannot move anything without the ML-DSA key.

Status: there is no shared deployment, because each Safe gets its own guard, deployed by you; the console offers it
on mainnet and testnet. It has been run on
Robinhood Chain testnet against the real Safe v1.4.1: a fresh Safe installed a guard
(`0x1b2EB8F4Ed5850ACd4C7940892D7C0231853817e`, Sourcify-verified) and moved ETH with the owner signature plus an
ML-DSA-44 co-signature; see the [evidence](/console/evidence) page. It was also tested on a fork of the same
contracts. Exact signatures live in `contracts/src/LatchSafeGuard.sol`. Not audited.

## Read this first: a guard can freeze a Safe

Removing or replacing the guard is itself a Safe transaction, and the guard checks it like any other. If the ML-DSA
key is lost, the Safe cannot execute anything again, including removing the guard. Before installing it on a Safe
that holds value:

- keep the ML-DSA keyfile backed up offline, in more than one place;
- run the whole flow on testnet with the same tools you will use on mainnet;
- remember that modules (if the Safe has any) are not checked by a v1.4 transaction guard.

## How it works

The guard is bound to one Safe and one ML-DSA-44 public key, both fixed at construction. To rotate the key, deploy a
new guard and switch to it with a (co-signed) Safe transaction.

```sol
constructor(IMLDSA44Verifier verifier, address safe, bytes memory mldsaPublicKey);
```

For each `execTransaction` the Safe calls `checkTransaction`. The guard asks the Safe for the transaction's own hash
(`getTransactionHash` at the nonce being used), rebuilds the digest below, reads the co-signature from the end of
`signatures`, and reverts unless it verifies.

```text
inner  = keccak256(abi.encode(safeTxHash, executor))
digest = keccak256(abi.encode(
  keccak256("latch.safe.guard.v1"), block.chainid, address(guard), address(safe), safeNonce, inner
))
```

- `safeTxHash` is the hash the Safe owners sign (the one shown in the Safe app), for nonce `safeNonce`.
- `executor` is the account that will call `execTransaction`. Binding it means a co-signed transaction cannot be
  submitted by someone else first.
- `digestFor(safeTxHash, executor, safeNonce)` returns the digest, so a signer does not have to rebuild it.
- Each digest is accepted once (`isUsed(digest)`), even if the Safe's nonce were ever reset.

## Passing the co-signature

Append the ABI-encoded ML-DSA signature to the owners' signatures:

```text
signatures = ownerSignatures || abi.encode(mldsaSignature)
```

That is 64 bytes of header (`0x20`, `2420`), the 2,420-byte signature and 12 bytes of zero padding. The Safe only
reads the owner signatures it needs, so the extra block does not disturb its own check; the fork test confirms this
with Safe v1.4.1.

| Revert | When |
|---|---|
| `CoSignatureMissing()` | No well-formed co-signature block at the end of `signatures` |
| `CoSignatureInvalid()` | The co-signature does not verify for this transaction and executor |
| `ReplayedDigest(digest)` | This digest was already used |
| `WrongSafe(caller, safe)` | A hook was called by anything other than the bound Safe |

## Cost

One ML-DSA-44 verification per Safe transaction, about 2.5M gas on top of the Safe's own cost:

```embed gas
```

## Tests

`contracts/test/LatchSafeGuard.t.sol` drives the guard through a Safe stand-in with the same call order as the real
Safe: valid and missing co-signatures, wrong key, wrong transaction, wrong executor, replay, removing the guard, and
the ERC-165 id `0xe6d7a83a`. `contracts/test/E2EV2.t.sol` uses the real verifier and a signature made by
`@noble/post-quantum`. `contracts/test/SafeGuardFork.t.sol` runs against the real Safe v1.4.1 singleton and proxy
factory and the Latch verifier on Robinhood Chain testnet:

```bash
cd contracts && LATCH_TESTNET_RPC=https://rpc.testnet.chain.robinhood.com forge test --mc SafeGuardFork -vv
```
