# Weekly revenue to $LATCH holders

Each week a share of Latch revenue (paid in USDG, 6 decimals) goes to $LATCH holders, in proportion to the
average balance they held during the week. Holders claim their share from `LatchMerkleDistributor` with a
Merkle proof published in this folder.

| Piece | Where |
| --- | --- |
| Distributor contract | `contracts/src/rewards/LatchMerkleDistributor.sol` (tests: `contracts/test/LatchMerkleDistributor.t.sol`) |
| Holder snapshot | `scripts/rewards/snapshot.ts` |
| Merkle tree builder | `scripts/rewards/build-merkle.ts` (library: `scripts/rewards/merkle.ts`) |
| Published weeks | `rewards/week-XX.json` (one file per week, never edited after publication) |
| Snapshot inputs and reports | `rewards/allocations-week-XX.json`, `rewards/allocations-week-XX.csv` |
| Exclusions | `rewards/exclusions.json` (format: `rewards/exclusions.example.json`) |

## The weekly process

Weeks are numbered from 1 and run Monday 00:00 UTC to the next Monday 00:00 UTC (`--week-end` is exclusive).
Run everything from the repository root after the week is over. Example: week 1 = 2026-12-21 to 2026-12-28,
`--week-start 1797811200 --week-end 1798416000`.

### 1. Snapshot

```sh
npx tsx scripts/rewards/snapshot.ts --dry-run \
  --week-start 1797811200 --week-end 1798416000 \
  --exclude rewards/exclusions.json --boost-latch-accounts
```

Read the dry run first. It prints the sample blocks, the holders, the exclusions that matched, and a
**REVIEW** list: holders with contract code that are neither Latch accounts nor excluded. Liquidity pools,
exchange and bridge wallets, the team's own wallets and vesting contracts must not earn rewards: add each one,
with its reason, to `rewards/exclusions.json` and run the dry run again until the REVIEW list holds only
contracts that should be paid (for example a holder's multisig). EOAs with an EIP-7702 delegation are counted as
ordinary holders and not listed.

Then write the allocations, with the week's USDG budget in base units (1 USDG = 1000000):

```sh
npx tsx scripts/rewards/snapshot.ts \
  --week 1 --week-start 1797811200 --week-end 1798416000 \
  --exclude rewards/exclusions.json --boost-latch-accounts \
  --payout-token 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168 --amount 2500000000 \
  --archive-rpc https://robinhood.drpc.org
```

This writes `rewards/allocations-week-01.json` (the input of the next step) and `rewards/allocations-week-01.csv`
(one row per holder: average balance, kind, exclusion, weight, share, allocation).

How the snapshot works:

- **Holders**: every address that appears in a `Transfer` log of $LATCH from its deployment block to the end of
  the week, minus the zero address, the token contract itself and the exclusions.
- **Samples** (`--samples`, default 7): the week is cut into equal slices of time and each slice is sampled once.
  The point inside each slice is derived from the hash of the week's last block, which nobody knows before the
  week ends, so a sample cannot be front-run with a short-lived buy; anyone can recompute it. `--no-jitter`
  samples the middle of each slice instead.
- **Balances**: the balance at each sample block is rebuilt from the `Transfer` logs. The official RPC keeps no
  old state (`eth_call` at a block more than about 20,000 blocks old fails), so `balanceOf` cannot be read there
  for most samples. The rebuild is checked against `balanceOf` at the head block every run, and at every sample
  block when `--archive-rpc` points at an archive node (`https://robinhood.drpc.org` works; its free tier allows
  only 100-block log ranges, so logs keep coming from the official RPC). Any difference stops the run.
- **Weight**: the average of the sampled balances. With `--boost-latch-accounts` it is doubled for holders that
  are official Latch accounts: an ERC-1167 proxy of the LatchAccount, LatchHybridAccount or LatchZKAccount
  implementation listed in `src/contracts/deployments.json` (`mainnet.implementations`) whose `latchKind()`
  returns the matching tag. `latchKind()` alone is not trusted, since any contract can return it.
- **Allocation**: `amount * weight / sum(weights)`, rounded down. The few base units left over (dust) are not
  distributed; they stay with the revenue wallet because `publishWeek` pulls only the sum of the claims.

### 2. Build the Merkle tree

```sh
npx tsx scripts/rewards/build-merkle.ts rewards/allocations-week-01.json
```

This writes `rewards/week-01.json` and prints the root and the `total`:

```json
{
  "week": 1,
  "root": "0x...",
  "token": "0x...USDG",
  "total": "2499999937",
  "totalAmount": "2500000000",
  "generatedAt": "2026-12-28T00:00:00.000Z",
  "claims": {
    "0xAbC...": { "amount": "1234567", "proof": ["0x...", "0x..."] }
  }
}
```

The tree is OpenZeppelin's `StandardMerkleTree` for `["address", "uint256"]` (double-hashed leaves, sorted
leaves, sorted pairs), built with viem only. `total` is the sum of the claims and is the exact amount to publish;
`totalAmount` is the budget it came from. The output is byte-for-byte reproducible from the allocations file
(`generatedAt` is the end of the week). The builder checks every proof against the root before it writes.

### 3. Publish the JSON in the repository

Commit `rewards/allocations-week-01.json`, `.csv` and `rewards/week-01.json` and merge them before anything goes
on-chain, so anyone can check the root against the files and rerun the snapshot. The `/rewards` page reads the
week files from here to show each holder's amount and to build the claim transaction.

### 4. The owner publishes the week on-chain

The owner (the Latch controller or multisig set at deployment) holds the week's USDG and sends, in one batch:

1. `USDG.approve(distributor, total)`
2. `distributor.publishWeek(1, root, total)`

`publishWeek` pulls exactly `total` with `transferFrom`, so the distributor only ever holds the funds of published
weeks. A week number can be published once, and nothing about a published week can be changed afterwards.

### 5. Holders claim

On `/rewards`, a holder (or anyone on their behalf; the tokens always go to the holder) calls
`claim(week, account, amount, proof)` with the values from `rewards/week-XX.json`. Each account claims once per
week. A claim can never take more than the week's own `total`, so a mistaken tree could not touch other weeks.

### 6. Sweep after the claim window

When `claimWindow` seconds have passed since `publishWeek`, anyone may call `sweep(week)`: the week's unclaimed
rest goes to `sweepTo` (the public revenue wallet) and further claims for that week revert. Until someone sweeps,
late claims still work.

## The contract

`LatchMerkleDistributor(token, owner, sweepTo, claimWindow)`; all four are immutable, `claimWindow` must be
between 1 and 365 days. There is no upgrade path and no admin function besides `publishWeek`: the owner cannot
move funds or change a week. Views: `isClaimed(week, account)` and `weekInfo(week)` returning
`(root, total, remaining, sweepAfter, swept)` (it cannot be called `weeks`, a reserved word in Solidity).
Transfers accept tokens that return `true` or nothing; fee-on-transfer tokens are refused at `publishWeek`.

## Checking a week independently

```sh
# same range, same flags: same sample blocks, same allocations, same root
npx tsx scripts/rewards/snapshot.ts --week 1 --week-start ... --week-end ... --exclude rewards/exclusions.json \
  --boost-latch-accounts --payout-token <USDG> --amount <amount> --out /tmp/a.json
npx tsx scripts/rewards/build-merkle.ts /tmp/a.json --out /tmp/w.json
# compare the root in /tmp/w.json with rewards/week-01.json and with weekInfo(1) on-chain
```
