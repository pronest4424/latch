---
title: Testnet
description: Robinhood Chain testnet details, the Latch contracts deployed there, and how to get test ETH.
group: Start
order: 4
---
Try everything on Robinhood Chain testnet before you touch mainnet. Testnet ETH has no value, the chain behaves like
mainnet, and the same Latch contracts live there (deployed 2026-12-10, source verified on
[Sourcify](https://repo.sourcify.dev/46630/0x3EE9DCe4a2bc8f17Eea59c0132Abf74E349b8d4f)).

## Network

| | Value |
|---|---|
| Name | Robinhood Chain Testnet |
| Chain id | 46630 |
| Currency | ETH |
| RPC used by Latch | `https://robinhood-testnet.drpc.org` (override with `RH_TESTNET_RPC`) |
| Explorer | `https://explorer.testnet.chain.robinhood.com` |

Robinhood's own documentation lists a public, rate-limited RPC at `https://rpc.testnet.chain.robinhood.com`
([Connecting to Robinhood Chain](https://docs.robinhood.com/chain/connecting)). Either works in a wallet. Mainnet is
chain id 4663; mixing the two up is the most common reason a transfer "disappears".

Latch's contracts are compiled with `evmVersion = "paris"`, because the testnet rejected the `PUSH0` opcode when we
last checked.

## Getting test ETH

Robinhood Chain testnet has a faucet at `https://faucet.testnet.chain.robinhood.com`, listed in
[BitGo's Robinhood Chain notes](https://developers.bitgo.com/docs/robinhood-chain). Paste your wallet address and
request ETH. You need ETH in two places:

- your browser wallet, which relays transactions and pays gas, and
- your Latch account, if you want it to send ETH.

## Latch contracts on testnet

The table below is read from the deployment file at request time. If it says "not deployed yet", the shared
contracts are not on this network and the console cannot create accounts there.

```embed contracts
```

The verifiers are stateless and shared. Each factory deploys small proxies that point at one implementation, so every
account of a kind runs the same code. See [contracts](/docs/contracts).

## Checking it is up

[System status](/status) probes the testnet RPC every 30 seconds (chain id, block, gas price, latency) and reads the
bytecode of every deployed Latch contract. To look at one account or controller, open
`/status/account/<address>?network=testnet` or `/status/controller/<address>?network=testnet`.

## Moving to mainnet

Every Latch digest includes the chain id, so a signature made on testnet never works on mainnet. Account and
controller addresses come from the factory's address and your inputs, so the same key and salt give the same address
on both networks only if the factories sit at the same address. Create fresh accounts and controllers on mainnet; you
can keep using the same keys.
