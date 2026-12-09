---
title: Factories
description: How the three factories deploy accounts and controllers at predictable CREATE2 addresses bound to their keys and settings.
group: Contracts
order: 5
---
Three factories create every Latch account and controller: `LatchAccountFactory`, `LatchHybridFactory` and
`LatchControllerFactory`. Each one deploys an ERC-1167 minimal proxy with CREATE2 and initializes it in the same
transaction, so there is no window in which someone else could initialize it first.

Exact signatures live in `contracts/src/LatchAccountFactory.sol`, `contracts/src/LatchHybridFactory.sol` and
`contracts/src/LatchControllerFactory.sol`.

## Functions

| Factory | `create` and `predict` arguments |
|---|---|
| `LatchAccountFactory` | `(bytes pk, address guardian, uint64 recoveryDelay, uint256 dailyLimit, bytes32 salt)` |
| `LatchHybridFactory` | `(bytes mldsaPk, bytes32 slhPk, address guardian, uint64 recoveryDelay, uint256 dailyLimit, bytes32 salt)` |
| `LatchControllerFactory` | `(bytes pk, uint64 delay, bytes32 salt)` |

- `predict(...)` is a view that returns the address `create` will use.
- `create(...)` deploys and initializes, then returns the address. If code already exists at that address it
  returns it without doing anything: calling `create` twice is safe.
- `deploymentSalt(...)` returns the CREATE2 salt actually used.
- `isDeployed(address)` is true for every proxy the factory created.
- `implementation()` is the locked contract behind every proxy; `mldsaVerifier()` (and `slhVerifier()` on the
  hybrid factory) are the verifiers every proxy uses.

## The salt binds the key and the settings

The salt you pass is not used directly. Each factory hashes it together with the key and every setup value:

```text
account:    keccak256(abi.encode(keccak256(pk), guardian, recoveryDelay, dailyLimit, salt))
hybrid:     keccak256(abi.encode(keccak256(mldsaPk), slhPk, guardian, recoveryDelay, dailyLimit, salt))
controller: keccak256(abi.encode(keccak256(pk), delay, salt))
```

So a predicted address can only ever hold a contract with that exact key and that exact setup. Nobody can see your
predicted address in the mempool and deploy something else there first. It also means changing any setting, even
the daily limit, gives a different address.

You can share and fund a predicted address before deployment. The funds wait at the address, and whoever later
calls `create` with the same arguments deploys exactly your account on top of them. Anyone may call `create`; the
caller only pays gas.

## Events

- `AccountCreated(account, keyHash, guardian, recoveryDelay, dailyLimit, salt)`
- `HybridAccountCreated(account, keyHash, slhPk, guardian, recoveryDelay, dailyLimit, salt)`
- `ControllerCreated(controller, keyHash, delay, salt)`

`keyHash` is `keccak256` of the ML-DSA public key, the same value as the `keyId` in a
[keyfile](/docs/keyfile-format).

## Validation happens in initialize

The factory passes the arguments to `initialize` on the new proxy, which checks them: a 1312-byte ML-DSA key, a
non-zero SLH-DSA key, a recovery delay of 1 to 90 days when a guardian is set, and a controller delay of 1 hour to 30
days. A bad value reverts the whole `create`.

## Addresses

```embed contracts
```

## Using them from code

From a script, call `predict` with a read-only client, then send `create` from any funded wallet. Simulate the
call first (for example with viem's `simulateContract`): a bad argument shows up as a revert before you pay gas. Pick a random 32-byte salt (`latchkit random-salt` prints one) unless you want a specific address
for the same key.

```embed gas
```
