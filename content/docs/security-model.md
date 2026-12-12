---
title: Security model
description: Who can do what in a Latch account or controller, what each part of the system is trusted with, and what it is not.
group: Security
order: 1
---
Latch moves the power to change a contract or spend from an account away from ECDSA keys and onto post-quantum signatures checked in Solidity. This page sets out the parties involved, what each one can and cannot do, and the assumptions the design rests on. Read it together with [limitations](/docs/limitations).

## The parties

| Party | Holds | Can | Cannot |
|---|---|---|---|
| Key holder | An ML-DSA-44 key (and for hybrid accounts an SLH-DSA-SHA2-128s key) | Sign operation digests that the contract will accept | Act without the contract's own checks: deadline, nonce, daily limit, timelock |
| Relayer | An ordinary wallet that pays gas | Submit a signed transaction, or choose not to | Change the calls, the value, the nonce or the deadline; any change breaks the signature |
| Guardian | An ordinary address, set by the account | Propose a new key for the account | Install that key before the recovery delay ends, or stop the owner from cancelling it |
| Anyone | Nothing | Run a queued controller op once it is ready, apply a scheduled limit raise, finish a recovery once it is due | Queue, cancel or sign anything |
| The Latch site and server | No keys | Read the chain, build digests, check signatures, store inspection reports | Sign, store keys, or move funds |

## What the contracts enforce

### Accounts

`LatchAccount` and `LatchHybridAccount` run a batch of calls only when the signature verifies over the digest defined in the [spec](/docs/digests-and-fingerprints). The digest binds the chain id, the account address, a sequential nonce, a deadline and the hash of every call, so a signature cannot be replayed on another chain, another account, or after it has been used once. The nonce moves before any external call runs.

Admin changes (`rotateKey`, `setDailyLimit`, `setGuardian`, `cancelRecovery`, `cancelDailyLimit`) are only reachable through a signed self-call inside `execute`. A hybrid account needs both signatures over the same digest for every operation, including its admin changes.

The daily limit caps native ETH sent by `execute` per UTC day. Lowering it applies at once; raising it waits one day (`LIMIT_RAISE_DELAY`). See [recovery and limits](/docs/recovery-and-limits).

### Controllers

`LatchController` turns every admin change into a public, delayed operation. Queueing needs a signature; the full calldata is emitted in the `Queued` event; the op can run only after `delay` and within a 14-day grace window; a signed cancel stops it. Changing the delay or rotating the controller key is itself a queued op, so it waits the current delay too. The delay is bounded between 1 hour and 30 days.

## What runs off-chain

- Keys are generated and used in your browser or in the `latchkit` CLI. Keyfiles hold an encrypted seed (scrypt and AES-256-GCM, see [keyfile format](/docs/keyfile-format)). The site keeps them in your browser's local storage; nothing is sent to the server.
- The ten-word [fingerprint](/docs/digests-and-fingerprints) lets you check that two screens are about to sign the same digest. Compare it every time you sign something you did not build yourself.
- The server stores inspection reports, workspaces keyed to an anonymous per-browser token, an activity log and status probes. It never receives a secret key.

## Assumptions

- ML-DSA-44 (FIPS 204) and SLH-DSA-SHA2-128s (FIPS 205) are secure as standardised. A hybrid account stays safe if one of the two families breaks.
- The on-chain verifiers match the standards byte for byte. The test suites check this against the noble library and NIST's ACVP sigVer vectors; see [evidence](/docs/evidence).
- The chain itself is honest. Robinhood Chain's own consensus and bridge keys are outside Latch's control.
- You read what you sign. A valid signature over a harmful batch is still valid.

## What Latch does not protect

ECDSA keys that remain elsewhere: a guardian that is an ordinary wallet, a relayer wallet, other owners of a contract you did not hand to a controller, and token approvals made before migrating. The [inspector](/docs/inspector) helps you find those paths.
