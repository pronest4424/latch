---
title: Evidence
description: Test results, gas measurements, contract sizes and known limitations, generated from real runs rather than typed by hand.
group: Console
order: 10
---
The evidence page at [/console/evidence](/console/evidence) is where Latch backs its claims with data. Every number on it comes from a file the build produces from test runs and deployments. Nothing on it is typed in by hand, and when something has not been measured yet the page says so instead of showing a placeholder number.

The tables below are the same live data, rendered when you load this page.

## Deployed contracts

The shared verifiers and factories on each network. Accounts and controllers are not listed: each person deploys their own through a factory.

```embed contracts
```

## Test suites

The Foundry suites under `contracts/test`, with pass and fail counts from the last recorded run. The suites check, among other things, that signatures made by `@noble/post-quantum` verify on-chain byte for byte and that tampered ones fail, that both verifiers give NIST's expected result on the ACVP sigVer vectors (`ACVPTest`), and that the Safe guard works with the real Safe v1.4.1 contracts on a testnet fork (`SafeGuardForkTest`).

```embed tests
```

## Gas

Measured gas for verification and for the main account and controller operations. Post-quantum signatures are checked in ordinary contract code, not a precompile, so they cost much more gas than an ECDSA `ecrecover`. Admin keys sign rarely, which is why Latch accepts that cost.

```embed gas
```

## Known limitations

```embed limitations
```

## What the page does not claim

- The contracts are **not audited**. Tests show the code does what the tests check, nothing more.
- Post-quantum here means the NIST standards FIPS 204 and FIPS 205, which are designed to resist known quantum attacks. Nobody can promise a scheme will never be broken; that is why [hybrid accounts](/docs/hybrid-accounts) exist.
- Latch is not affiliated with Robinhood.

For the reasoning behind these limits, read the [security model](/docs/security-model) and [limitations](/docs/limitations).
