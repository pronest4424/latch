---
title: Credits
description: Bulk reports and daily monitors on the credits page, free today with small limits, the LATCH token, and how paid credits work once they are switched on.
group: Console
order: 12
---
The credits page at [/console/credits](/console/credits) runs two extras that cost the server real work: **bulk reports** and **daily monitors**. Credits are a line in the site's own ledger, not a token: they cannot be transferred, earn nothing and are never refunded as money.

**The LATCH token** is an ERC-20 on Robinhood Chain mainnet at [`0x06629946F09d1ccC242a45e15836376DD45607A0`](https://robinhoodchain.blockscout.com/token/0x06629946F09d1ccC242a45e15836376DD45607A0). It is the only token that is ours. Paid credits are not switched on yet (no treasury address is configured), so both extras run free with small limits. Latch is not affiliated with Robinhood.

## What you get today, for free

- **Bulk reports.** Paste up to 10 Robinhood Chain mainnet addresses and get an authority report for each, the same one the [inspector](/docs/inspector) makes. Requests are rate limited per IP address.
- **Daily monitors.** Sign in with your wallet and each wallet can keep up to 3 monitors. A monitor checks a mainnet address when you add it and then once a day, and raises an alert in the page when its exposure gets worse.

Signing in uses a standard wallet sign-in message (EIP-4361, "Sign-In with Ethereum"). The signature only proves which wallet you control. It cannot move funds, and the session it creates names your address and nothing else.

## How paid credits would work

Paid credits switch on when the site has both a token address (`NEXT_PUBLIC_TOKEN_ADDRESS`, LATCH) and a treasury address (`CREDITS_TREASURY`, not set yet). Then:

| Rule | Value |
|---|---|
| Price | 1,000 LATCH per credit |
| Holder price | 850 LATCH per credit for wallets holding at least 1,000,000 LATCH |
| Sign-in | Wallet sign-in (EIP-4361) before any quote |
| Quote | Valid for 30 minutes |
| Payment | One ERC-20 transfer from the signed-in wallet to the treasury |
| Credited | After 12 confirmations on Robinhood Chain mainnet |
| Bulk report | 1 credit per address, refunded if the report fails |
| Monitor | 1 credit per daily check |

While you are signed in, the credits panel reads your wallet's LATCH balance before you ask for a quote and says which rate the quote will use (`GET /api/token-tier`). The quote reads the balance again; the preview changes nothing.

The server checks the payment on-chain: the transaction must contain token transfers from your signed-in wallet to the treasury that add up to the quoted amount, mined before the quote expired. A transaction can be credited only once.

## What credits never touch

Credits do not change how keys work. Keys stay in your browser or the CLI, encrypted with your password. The server never signs and never stores keys, and no payment gives anyone power over a Latch account or controller: only a post-quantum signature does that. The inspector, the console, the CLI, the docs, the MCP server and the status pages stay free.

## If you see a token claiming to be Latch

The only Latch token is LATCH at `0x06629946F09d1ccC242a45e15836376DD45607A0` on Robinhood Chain mainnet. Compare the address character by character with this page, on the site you reached by typing its address yourself. Any other contract using the name, on any chain, is not ours. Report it through [disclosure](/docs/disclosure).

Holding LATCH gives no power over any Latch account or controller and no claim on anything: only a post-quantum signature moves an account. We make no promises about its price or value, and nothing here is investment advice.
