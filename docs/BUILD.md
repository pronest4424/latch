# Building Latch pages: conventions for everyone working in this repo

Latch is our own post-quantum key product for Robinhood Chain. The feature list follows a reference site, but
**never** copy its name, copy, layout, code or images (see `.recon/inventory.md` for what features exist; it's a
feature list, not a style guide). All copy is in English, plain, active voice, sentence case.

## Stack
- Next.js 16.5 App Router (`src/app`), React 19, Tailwind v4 (tokens in `src/app/globals.css`), TypeScript strict.
  `cacheComponents` is OFF: use `export const dynamic = "force-dynamic"` on route handlers that read live data.
  Dynamic route params are async: `{ params }: PageProps<"/console/chains/[id]">` → `const { id } = await params`;
  route handlers: `(req, ctx: RouteContext<"/api/x/[id]">)`. Run `npx next typegen` after adding routes, before `tsc`.
- viem 2, `@noble/post-quantum` 0.8 (API: `ml_dsa44.sign(msg, sk, {context})`, `verify(sig, msg, pk, {context})`).
- Server storage: `src/lib/server/db.ts` (`getDb()` node:sqlite, tables listed there; add tables there with
  `CREATE TABLE IF NOT EXISTS`). Rate limit: `src/lib/server/rate-limit.ts`. Never import server modules into client
  components (they start with `import "server-only"`).
- D: drive is exFAT, Windows, Git Bash. Dev server for checks runs on port 3200 (already running: `http://localhost:3200`;
  don't start another on 3200, don't kill it; if you need your own use 3201+).

## Shared code you must reuse (don't duplicate)
- `src/lib/latch/digest.ts` — digests, `fingerprint()` (10 words), tags. `src/lib/latch/pq.ts` — keygen/sign/verify,
  `SCHEMES`. `src/lib/latch/keyfile.ts` — encrypted latchkey/v1 files (browser + CLI). `src/lib/latch/abi.ts` — ABIs and
  calldata encoders. `src/lib/latch/chains.ts` — RH mainnet 4663 / testnet 46630, `explorer()`.
- `src/lib/inspect/inspect.ts` — authority inspector (`inspect(network, address)` → nodes/edges/findings/score).
  `src/lib/server/inspections.ts` — persisted inspections (`runInspection`, `getInspection`, `recentInspections`).
- `src/lib/client/store.ts` — browser state (`useStore`, `actions`): network, keys, tracked accounts, watchlist,
  `workspaceToken` (an anonymous per-browser id; send it as header `x-latch-owner` so workspaces are private per browser).
- `src/lib/client/wallet.ts` — EIP-6963 wallet, `relay(network, {to,data,value})` (simulates first, then sends).
- `src/lib/readiness.ts` (`readiness()`), `src/lib/evidence.ts` (`evidence()`, `gasOf(id)`), `src/lib/deployments.ts`.
- UI kit `src/components/ui.tsx`: `Panel` (framed drawing with corner ticks, `tone` blue|deep|paper), `Button`,
  `ButtonLink`, `Field`, `Input`, `Textarea`, `Select`, `Mark` (tone pq|ecdsa|critical|muted|ok), `Copy`, `Hex`, `Stat`,
  `Note`, `cx`. Console pages: wrap content with `PageTitle` from `src/components/console-shell.tsx` (the console layout
  is already applied by `src/app/console/layout.tsx`). Public pages: `SiteHeader` / `SiteFooter` from
  `src/components/site-chrome.tsx`.

## Look: cyanotype blueprint
- Prussian blue sheet (`bg-prussian`, `.sheet` drafting grid, `.sheet-quiet` dot grid, `bg-prussian-deep`), white line
  work (`border-line`, `border-line-strong`), text `text-paper` / secondary `text-paper-dim`.
- **Amber `text-sodium` / `Mark tone="ecdsa"` = ECDSA keys a quantum computer could take. White `Mark tone="pq"` =
  post-quantum.** Red `signal` only for critical. Frost `text-frost` for "ok/live". Keep this meaning everywhere.
- Type: Archivo variable. Headlines `.display` (wide, heavy). Sub-heads `.wide`. Hex/addresses/code `font-mono`/`.hex`
  only (never for labels). No ALL-CAPS labels, no eyebrow labels above headings, no "A · B · C" meta strings, no `→`
  in link text, no numbered markers unless the content is a real sequence, no rounded SaaS cards, no gradients,
  no drop shadows on content. Hairline frames (`Panel`) and diagrams drawn as SVG line art in `currentColor`.
- Charts: SVG/CSS bars in paper/amber on blue; label axes; tabular numbers.
- Long reading (docs) uses the positive print: `.paper` background, `.prose-doc` typography.
- Mobile first: everything works at 390 px wide with no sideways scroll; tables get `overflow-x-auto` wrappers.
  Visible focus, labels on every input, `aria-live` on results, respect reduced motion.

## Honesty rules
- Every number is real (from chain reads, `evidence.json`, tests) or labelled "simulated"/"example".
- Never write "quantum-proof"; say "designed to resist known quantum attacks" / "post-quantum (NIST FIPS 204/205)".
- Not audited; not affiliated with Robinhood. Token: LATCH `0x06629946F09d1ccC242a45e15836376DD45607A0` (Robinhood Chain mainnet), only a credits
  holder discount; paid credits switch on only when `CREDITS_TREASURY` is also set. Never talk price.
- Keys never leave the browser/CLI. The server never signs and never stores keys.

## Done for a page
`npx next typegen && npx tsc --noEmit` clean, `npx eslint <your files>` clean, page renders at
`http://localhost:3200/<route>` with no console errors (use
`node ~/.claude/skills/clone-site/scripts/shot.mjs http://localhost:3200/<route> <out.png> --width=390,1440 --full`
and look at the PNG), APIs answer with correct JSON and proper 4xx on bad input. Don't git commit.
