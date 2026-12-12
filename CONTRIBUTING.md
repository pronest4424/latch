# Contributing to Latch

Thanks for helping. Latch handles keys that guard real funds, so the bar is correctness first, then clarity.

Security problems do not go in issues or pull requests: see [SECURITY.md](SECURITY.md).

## Set up

```bash
npm install
npm run dev                               # http://localhost:3000
cd contracts && forge test                # Foundry 1.x, solc 0.8.28
git config core.hooksPath .githooks       # secret scan before every commit
```

## Before you open a pull request

- `npx next typegen && npx tsc --noEmit` and `npx eslint` are clean.
- `cd contracts && forge test` passes. A contract change regenerates the evidence and ABIs:
  `node scripts/build-evidence.mjs` and `node scripts/sync-abis.mjs`.
- A digest or keyfile change updates [docs/spec.md](docs/spec.md) and still passes
  `npx tsx scripts/e2e-chain.ts --anvil …` (the SDK and the contracts must compute the same digest).
- Pages work at 390 px wide with no sideways scroll and no console errors.
- Never commit keys, keystores, passwords or `.env*` files. `.keys/` is ignored for local deployer keystores.

## Honesty rules

These apply to code, docs, UI copy and commit messages.

- Every number is real (chain reads, `src/data/evidence.json`, test output) or labelled "simulated" or "example".
- Never write "quantum-proof" or "quantum-safe". Say "designed to resist known quantum attacks" or
  "post-quantum (NIST FIPS 204/205)".
- Latch is not audited and not affiliated with Robinhood; say so where it matters.
- The LATCH token (`0x06629946F09d1ccC242a45e15836376DD45607A0`, Robinhood Chain mainnet) is never required to use
  Latch. No price talk anywhere.
- Keys never leave the browser or the CLI. The server never signs and never stores keys.

## Code map

- `src/lib/latch/`: the SDK. `digest.ts` (digests, ten-word fingerprint), `pq.ts` (keygen, sign, verify),
  `keyfile.ts` (encrypted `latchkey/v1` files, shared by browser and CLI), `abi.ts`, `chains.ts`.
- `src/lib/inspect/`: the authority inspector. `src/lib/server/`: storage (`node:sqlite`), rate limits, credits,
  status probes. Server modules start with `import "server-only"`; never import them into client components.
- `src/components/ui.tsx`: the UI kit (`Panel`, `Button`, `Field`, `Mark`, `Note`, …). Reuse it instead of new
  one-off components.
- `contracts/`: Foundry project, see [contracts/README.md](contracts/README.md). `cli/latchkit.ts`: the CLI.
- `content/docs/`: the documentation site, in Markdown.

Next.js here is 16.5 with the App Router and `cacheComponents` off. Route params are async
(`const { id } = await params`); run `npx next typegen` after adding a route.

## Look

The site is a cyanotype blueprint: Prussian blue sheet, white line work, Archivo and JetBrains Mono.

- **Amber** (`text-sodium`, `Mark tone="ecdsa"`) always means an ECDSA key a quantum computer could take.
  **White** (`Mark tone="pq"`) means post-quantum. Red only for critical. Keep that meaning everywhere.
- Hex, addresses and code in the mono face only. Sentence case, no all-caps labels, no gradients or drop shadows,
  hairline frames (`Panel`) and SVG line art.
- Long reading (docs) uses the paper print: `.paper` background with `.prose-doc` typography.
- Visible focus, a label on every input, `aria-live` on results, and respect for reduced motion.

## Licence

By contributing you agree that your work is released under the [MIT licence](LICENSE).
