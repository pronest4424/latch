---
title: Holder rewards
description: How a share of Latch API revenue reaches LATCH holders each week through a Merkle claim, and what it does not promise.
group: Project
order: 6
---
Part of what the [paid API](/docs/paid-api) earns can go to LATCH holders, week by week, in USDG. Holders claim it
themselves from a small contract. It depends entirely on real API revenue: there is no fixed amount, rate or schedule,
and nothing is promised.

**Claim:** [/rewards](/rewards) · **Numbers:** [/rewards/stats](/rewards/stats) · **Contract:**
`LatchMerkleDistributor` (not audited)

## The flow

```text
API payments (USDG) -> public revenue wallet -> each week, a share -> LatchMerkleDistributor (that week only) -> holders claim
```

1. **Revenue wallet.** Every API payment goes to one public, dedicated address that is used for nothing else and is
   never the deployer. It is shown on the dashboard.
2. **Snapshot.** After each week, `scripts/rewards/snapshot.ts` computes each holder's *average* LATCH balance over the
   week from several sample points. The sample points depend on the hash of the week's last block, so nobody can know
   them in advance, and a buy just before a snapshot followed by a sale does not pay. Liquidity pools, exchange and
   bridge wallets, team and contract addresses are excluded (`rewards/exclusions.json`). LATCH held inside a Latch
   account can count double.
3. **Merkle tree.** `scripts/rewards/build-merkle.ts` turns the allocations into `rewards/week-XX.json` (every
   address, its amount and its proof) and a root. The file is published in the repository before anything is paid.
4. **Publish.** The publisher (a Latch controller or a multisig, never the deployer) calls `publishWeek(week, root,
   total)`, which pulls exactly that week's total into the distributor. The contract only ever holds published weeks.
5. **Claim.** Anyone can send a claim for an address with its proof; the USDG always goes to that address. Each
   address claims each week once.
6. **Sweep.** After the claim window, anyone can call `sweep(week)`: what was not claimed goes back to the revenue
   wallet.

## The contract

`contracts/src/rewards/LatchMerkleDistributor.sol` follows the Uniswap MerkleDistributor pattern with OpenZeppelin's
sorted-pair Merkle proofs (leaf = `keccak256(bytes.concat(keccak256(abi.encode(account, amount))))`).

- No upgrades and no admin beyond `publishWeek`. The publisher can neither change a published week nor take tokens out.
- Owner, token, revenue wallet and claim window are fixed at deployment.
- Each week keeps its own balance, so a wrong tree can never spend another week's funds.
- 29 Foundry tests (claims, double claims, wrong proofs, amounts, accounts and weeks, sweep timing, fuzzing, and a tree
  made by the TypeScript builder). **It is not audited**; that is why it only holds one week at a time.

## What this is not

- Not a promise of returns or a yield. A week with no API revenue pays nothing.
- Not required to use Latch: the API, the console and the contracts work the same with or without LATCH.
- Rewards are paid by a transparent, public process; the code, the weekly files and every transaction are public.
