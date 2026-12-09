---
title: Quick start
description: Create a post-quantum key, open a Latch account on testnet, fund it and send a signed transaction.
group: Start
order: 3
---
This walk-through takes you from nothing to a signed transaction from a post-quantum account on Robinhood Chain
testnet. It takes about ten minutes. You need a browser wallet with a little testnet ETH to pay gas; see
[testnet](/docs/testnet) for the network details and where to get ETH.

Use testnet first. The contracts are not audited.

## 1. Generate a post-quantum key

In the console, open [Keys](/console/keys) and use **Generate a key**. Pick ML-DSA-44, give it a label if you like and
set a password of at least 12 characters. The key is created and encrypted in your browser; nothing is sent to the
server. Download the backup file and keep it with its password: losing either loses the key.

Prefer the terminal? From a checkout of the repository:

```bash
npx tsx cli/latchkit.ts keygen --scheme ml-dsa-44 --out me.latchkey.json
npx tsx cli/latchkit.ts show me.latchkey.json
```

Both produce the same `latchkey/v1` file ([format](/docs/keyfile-format)), so a key made in one opens in the other.

## 2. Create the account

Open [Accounts](/console/accounts) in the console, choose your key and the testnet network, and decide on the two
safety rails:

- a **daily ETH limit** (0 means no limit; raising it later waits one day), and
- an optional **guardian** with a recovery delay between 1 and 90 days.

The console asks the factory's `predict` function for the address first, so you can see it before you pay anything.
The address depends on your public key, the guardian, the delay, the limit and a salt, so nobody can take it with a
different key. Your wallet then sends `create`, which deploys and sets up the account in one transaction. Calling
`create` again with the same inputs returns the same account. See [factories](/docs/factories).

`latchkit` has no deploy command; if you work from the CLI, call the factory's `create` with any tool you like.

## 3. Fund it

Send some testnet ETH from your wallet to the account address. It is an ordinary address and accepts plain transfers.

## 4. Sign an operation

An operation is a list of calls plus a deadline. The account signs a 32-byte digest of the chain id, its own address,
its current nonce, the deadline and the calls ([digests](/docs/digests-and-fingerprints)). In the console, fill in
the transfer, unlock the key with its password, check the ten-word fingerprint and sign. On the CLI:

```bash
# calls.json: [{"target":"0xRecipient…","value":"1000000000000000","data":"0x"}]
npx tsx cli/latchkit.ts digest account --chain 46630 --account 0xYourAccount… \
  --nonce 0 --deadline +1h --calls calls.json
npx tsx cli/latchkit.ts sign me.latchkey.json 0xDigest… --out sig.hex
```

The first operation uses nonce 0. Later ones use the value of `nonce()`, which the account's
[status page](/docs/status-pages) shows.

## 5. Relay it

Wrap the calls, the deadline and the signature into `execute` calldata and send it to the account address from any
wallet, with value 0:

```bash
npx tsx cli/latchkit.ts calldata account --calls calls.json --deadline <unix seconds> --sig sig.hex
```

Use the exact deadline the `digest` step printed. The console does this step for you: it simulates the call, then asks
your wallet to send it. The wallet pays gas and has no other power. If anything differs from what you signed, the
account reverts with `InvalidSignature`.

## Next

- Watch the account at `/status/account/<address>?network=testnet`.
- Put an admin key behind a [controller](/docs/controllers).
- Read about [recovery and limits](/docs/recovery-and-limits) before you move real value.
