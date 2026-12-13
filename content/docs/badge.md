---
title: Authority badge
description: A small SVG badge that shows what the inspector found for a contract, for a README or a website.
group: Console
order: 2.2
---
Every authority report has a **Badge** section with an image you can put in a README or on a website, and the Markdown and HTML to copy. The badge links back to the [inspector](/docs/inspector) for the same address, so anyone can read the full report.

## The URL

```text
https://<site>/badge/<address>.svg
https://<site>/badge/<address>.svg?network=testnet
```

Mainnet is the default. The `.svg` ending is optional.

## What it says

The left side reads "latch authority". The right side states what the latest report found, then the exposure score:

| Text | When | Colour |
|---|---|---|
| `N ECDSA keys in control` | N wallet keys sit at the bottom of the authority graph | red if any of them has its public key on-chain, amber if none has |
| `wallet key (ECDSA)` | the address is a wallet, not a contract | red or amber, as above |
| `post-quantum keys only` | every path we could follow ends in a Latch account or controller | white |
| `no admin key found` | no owner, admin, role or Safe that a key controls | light blue |

The exposure score (0 to 100, higher is worse) is the same heuristic as in the report: see [Inspector](/docs/inspector#findings-and-the-score). Hovering the badge shows the block, the date and the report's one-line summary.

The badge describes who holds the keys. It is not a security rating, it does not mean a contract is safe, and nothing about it is an audit.

## How fresh it is

A report of the same address up to an hour old is reused. Otherwise the server inspects the address when the badge is requested, at most 20 fresh inspections per 10 minutes per IP address; past that the badge says "busy, try again later" until a report exists. The image may be cached for 10 minutes by browsers and CDNs, so after you re-inspect, a README can show the previous badge for up to 10 minutes. The report page's preview is that report's own badge (`/badge/<address>.svg?report=<id>`, which never changes), so it matches the report at once.

## Embed it

Markdown:

```markdown
[![Latch authority](https://<site>/badge/0x....svg)](https://<site>/console/inspect?address=0x...&network=mainnet)
```

HTML:

```html
<a href="https://<site>/console/inspect?address=0x...&network=mainnet"><img src="https://<site>/badge/0x....svg" alt="Latch authority" height="20"></a>
```

The report page fills in the address and the site for you.
