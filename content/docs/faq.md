---
title: Frequently asked questions
description: Short answers to the questions people ask most about Latch, its keys, its cost and its limits.
group: Project
order: 3
---
Short answers, with links to the pages that explain each one properly.

## Does Latch guarantee safety against quantum computers?

No, and nothing can. Latch uses ML-DSA-44 (NIST FIPS 204) and SLH-DSA-SHA2-128s (NIST FIPS 205), which are designed to resist known quantum attacks. A hybrid account needs both, so it stays safe if either family is broken. See [keys and signatures](/docs/keys-and-signatures).

## Is a quantum computer able to break ECDSA today?

No public machine can. The risk is that public keys already on-chain stay there forever, so they can be attacked later. The [quantum threat](/docs/quantum-threat) page explains this with sources.

## Is it audited?

No. The contracts and verifiers have tests, published on the [evidence](/docs/evidence) page, but no independent review. Start on testnet and read [limitations](/docs/limitations).

## Is Latch made by Robinhood?

No. Latch is an independent project that runs on Robinhood Chain. It is not affiliated with or endorsed by Robinhood.

## Is there a token?

Yes: LATCH, an ERC-20 on Robinhood Chain mainnet at `0x06629946F09d1ccC242a45e15836376DD45607A0`. It is the only token that is ours; check the address before you trust any other. Nothing in Latch needs it, the site does not sell it, and its one use here is a holder discount on paid [credits](/docs/credits). It gives no power over any account or controller, and we make no promises about its price.

## Does the server see my keys?

No. Keys are generated and used in your browser or in `latchkit`. The browser keeps an encrypted keyfile in local storage; the server never receives it and never signs. See [security model](/docs/security-model).

## Why do I still need an ordinary wallet?

Someone has to pay gas. Any wallet can relay a signed Latch transaction, but it cannot change what was signed. The account only checks the post-quantum signature.

## What happens if I lose my key?

If you set a guardian, it can propose a new key, which the account installs after the recovery delay (1 to 90 days). Without a guardian, the account is locked for good. See [recovery and limits](/docs/recovery-and-limits).

## What if someone steals my key?

They can sign anything the key can sign, including an immediate key rotation. The daily limit slows down native ETH leaving the account, but it does not cover tokens. Move funds you care about to a fresh account as soon as you suspect a leak, and keep large holdings behind a [controller](/docs/controllers), where every change waits in public.

## Can I raise my daily limit right away?

No. Lowering is immediate; raising waits one day and then anyone can apply it. Setting the limit again replaces a pending raise.

## How much gas does a signature check cost?

Much more than ECDSA, because it runs in contract code. Live figures:

```embed gas
```

## Why ML-DSA-44 and not a larger set?

It is the smallest ML-DSA set (NIST category 2), which keeps signatures and gas lower. The trade-off is listed in [limitations](/docs/limitations).

## Can an AI agent use my account?

An agent can propose operations and read state through the [MCP server](/docs/mcp). A person or a signing policy holds the post-quantum key, and the contract still enforces the daily limit and the controller delay. The agents page has a simulator.

## Which networks are supported?

Robinhood Chain mainnet (chain id 4663) and testnet (chain id 46630). Check [contracts](/docs/contracts) for where Latch is deployed.
