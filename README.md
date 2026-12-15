<p align="center">
  <img src="docs/assets/banner.jpg" alt="Cyanotype print of a door bolt whose bolt is a lattice grid, with a branching hash tree growing from its handle" width="100%">
</p>

<h1 align="center">Latch</h1>

<p align="center">
  <strong>Post-quantum keys for the contracts and treasuries on Robinhood Chain.</strong><br>
  ML-DSA-44 (FIPS 204) and SLH-DSA-SHA2-128s (FIPS 205), verified in full on-chain, in Solidity.
</p>

<p align="center">
  <a href="https://www.latchlabs.tech">Website</a> ·
  <a href="https://www.latchlabs.tech/docs">Docs</a> ·
  <a href="https://www.latchlabs.tech/console/evidence">Live evidence</a> ·
  <a href="https://www.latchlabs.tech/status">Status</a> ·
  <a href="https://x.com/Latchquant">X</a>
</p>

<p align="center">
  <img alt="Licence: MIT" src="https://img.shields.io/badge/licence-MIT-143a7b">
  <img alt="Solidity 0.8.28" src="https://img.shields.io/badge/solidity-0.8.28-143a7b">
  <img alt="forge test: 86 passing" src="https://img.shields.io/badge/forge%20test-86%20passing-143a7b">
  <img alt="Robinhood Chain: mainnet and testnet" src="https://img.shields.io/badge/Robinhood%20Chain-mainnet%20%2B%20testnet-143a7b">
  <img alt="Source verified on Sourcify" src="https://img.shields.io/badge/Sourcify-verified-143a7b">
</p>

[![LATCH on HEY Research Lab](https://heyresearch.xyz/api/badge/latch)](https://heyresearch.xyz/project/latch?utm_source=badge&utm_medium=readme)

> [!WARNING]
> **Not audited.** The verifiers are new, hand-written cryptographic code. Do not put significant value behind them
> until they have had an independent review. Latch is not affiliated with Robinhood, and nothing here is
> "quantum-proof": it uses the NIST standards that are designed to resist known quantum attacks.

## Why

The owner, upgrade and treasury keys of most Robinhood Chain contracts are secp256k1 (ECDSA) keys. Once such a key has
signed a transaction, its public key is on-chain, and a large enough quantum computer running Shor's algorithm could
derive the private key from it. Whoever holds that key can upgrade the contract or empty the treasury.

Latch moves that authority behind NIST's post-quantum signatures. A Latch account or controller acts only on an
ML-DSA-44 signature (and, for the hybrid account, an SLH-DSA signature as well), checked by verifier contracts that
implement FIPS 204 and FIPS 205 in full. Any ordinary wallet can relay the call and pay gas; it has no authority of
its own.

## What is in the repository

<table>
  <tr>
    <td width="33%" valign="top"><img src="public/prints/account.webp" alt="Cyanotype print of a chest with a keyhole"><br><strong>Post-quantum account</strong><br>Runs a batch of calls only with an ML-DSA-44 signature. Daily ETH limit (raising it waits a day), optional guardian recovery (1 to 90 days, vetoable by the owner), ERC-1271.</td>
    <td width="33%" valign="top"><img src="public/prints/hybrid.webp" alt="Cyanotype print of two crossed keys"><br><strong>Hybrid account</strong><br>Every operation needs ML-DSA-44 <em>and</em> SLH-DSA-SHA2-128s over the same digest: lattices and hash trees, so one broken assumption is not enough.</td>
    <td width="33%" valign="top"><img src="public/prints/controller.webp" alt="Cyanotype print of an hourglass and a padlock"><br><strong>Timelocked controller</strong><br>Holds <code>owner()</code>, a ProxyAdmin or <code>DEFAULT_ADMIN_ROLE</code>. Each change is signed, published in full, then waits 1 hour to 30 days before anyone can execute it.</td>
  </tr>
  <tr>
    <td valign="top"><img src="public/prints/inspector.webp" alt="Cyanotype print of a magnifying glass and a twig"><br><strong>Authority inspector</strong><br>Paste a contract address. It follows owners, proxy admins (EIP-1967), AccessControl admins, Safe owners and timelocks down to the keys, and marks ECDSA keys already exposed on-chain.</td>
    <td valign="top"><img src="public/prints/key.webp" alt="Cyanotype print of a key with a lattice bit"><br><strong>latchkit CLI and SDK</strong><br>Offline encrypted keyfiles, digests, ten-word fingerprints, sign and verify, calldata and a read-only inspector. The browser and the CLI share one keyfile format.</td>
    <td valign="top"><img src="public/prints/agent.webp" alt="Cyanotype print of a mechanical hand holding keys"><br><strong>MCP server</strong><br><code>/api/mcp</code> over streamable HTTP with 10 read-only tools for AI agents. Agents read and propose; only a person's post-quantum key can sign.</td>
  </tr>
</table>

New since v0.1.0, live on mainnet and testnet since 2026-12-13: **LatchControllerV2**, a controller with a separate cold
key that can `pause()` a protected contract in one block and do nothing else; **LatchSafeGuard**, a Safe guard that
requires an ML-DSA-44 co-signature on every Safe transaction (tested against the real Safe v1.4.1 on a testnet
fork); and **LatchBatchVerifier**, which checks several signatures in one call and stops at the first bad one. In
the console: a **watchtower** that sends signed webhook or Telegram alerts when a watched Latch contract emits an
event, a **migration plan** on every authority report (the exact handover calls, simulated), and an **authority
badge** (`/badge/<address>.svg`) for a README.

New on mainnet since 2026-12-15: **LatchZKAccount**, an account that also accepts a 356-byte SP1 Groth16 proof of its
ML-DSA-44 signature instead of the signature itself. The same transfer cost 301,654 gas with a proof and 2,572,673
with the signature (8.5x); making the proof took about 36 minutes on a 4-core CI machine, and the signature path always
stays available. Not audited: an [internal review](docs/audit/INTERNAL-REVIEW-ZK.md) fixed four findings before
deployment. See [`research/zk-mldsa-groth16`](research/zk-mldsa-groth16) and the
[docs page](https://www.latchlabs.tech/docs/latch-zk-account).

The console also has a chain readiness tracker (18 chains, every entry sourced), an exposure checker for six EVM
chains, portfolio and workspaces with migration plans, a signing lab, live evidence, a docs assistant, and off-chain
credits for bulk reports and monitors.

## How it works

<p align="center">
  <img src="docs/assets/how-it-works.jpg" alt="Cyanotype print: a key with a lattice bit, an arrow to a seal stamp and quill, an arrow to a padlocked latch" width="80%">
</p>

```
 browser / latchkit                      Robinhood Chain
 ┌──────────────────────┐   calldata    ┌───────────────────────────────────────────┐
 │ keyfile (scrypt+GCM) │──────────────▶│ relay wallet (any ECDSA wallet, pays gas) │
 │ digest → 10 words    │               └───────────────┬───────────────────────────┘
 │ ML-DSA / SLH-DSA sig │                               ▼
 └──────────────────────┘               ┌──────────────────────────────┐   staticcall
                                        │ LatchAccount / Hybrid /      │──────────────▶ MLDSA44Verifier
                                        │ LatchController (policy)     │──────────────▶ SLHDSASha2128sVerifier
                                        │ nonce, limit, delay, guardian│
                                        └──────────────────────────────┘
```

1. The key is generated and kept in the browser or in `latchkit`, encrypted with your password (scrypt and
   AES-256-GCM). The server never sees it and never signs.
2. Every action becomes a digest bound to the chain id, the contract, a nonce and a deadline. You compare its
   ten-word fingerprint before signing.
3. Any wallet relays the signed call. The account or controller asks the verifier contract, then applies its own
   policy: nonce, daily limit, timelock, guardian.

The digest format, contexts and factories are specified in [docs/spec.md](docs/spec.md). The site, the CLI, the MCP
server and the contracts compute the same digest, and `scripts/e2e-chain.ts` checks that against a deployed contract.

## Deployments

Both networks were deployed on 2026-12-10, and the v2 contracts (`LatchControllerV2Factory` and
`LatchBatchVerifier`) were added on 2026-12-13. No contract has an owner, so the deployers hold no role. All 22
contracts (seven per network, plus the four implementations each set of factories created) are verified on
[Sourcify](https://sourcify.dev) with creation and runtime bytecode matching. It is a `match`, not an `exact_match`,
because the build drops the CBOR metadata hash. Live bytecode and signature checks run on the
[evidence page](https://www.latchlabs.tech/console/evidence).

### Robinhood Chain mainnet (chain id 4663)

| Contract | Address |
|---|---|
| MLDSA44Verifier | [`0xA6b0030835075dD4eCF864Cf0277Fc526d566eBF`](https://robinhoodchain.blockscout.com/address/0xA6b0030835075dD4eCF864Cf0277Fc526d566eBF) |
| SLHDSASha2128sVerifier | [`0x07CC6Ab286E3408Cf65708ce218B4C6d7316BceE`](https://robinhoodchain.blockscout.com/address/0x07CC6Ab286E3408Cf65708ce218B4C6d7316BceE) |
| LatchAccountFactory | [`0x11fe155Bbf83558D4d198C5eB88fDA4644d4120e`](https://robinhoodchain.blockscout.com/address/0x11fe155Bbf83558D4d198C5eB88fDA4644d4120e) |
| LatchHybridFactory | [`0xd8782178acC8607cE41BCD6731CfcA14cc60eEe6`](https://robinhoodchain.blockscout.com/address/0xd8782178acC8607cE41BCD6731CfcA14cc60eEe6) |
| LatchControllerFactory | [`0x63fF4312D177E5417914C305f753f9F57ECa452c`](https://robinhoodchain.blockscout.com/address/0x63fF4312D177E5417914C305f753f9F57ECa452c) |
| LatchControllerV2Factory | [`0x431144B4239D9469C546383727e2bde409566651`](https://robinhoodchain.blockscout.com/address/0x431144B4239D9469C546383727e2bde409566651) |
| LatchBatchVerifier | [`0x964371285Cf299C1e07d79fb65555FCCB0FBdA61`](https://robinhoodchain.blockscout.com/address/0x964371285Cf299C1e07d79fb65555FCCB0FBdA61) |
| LatchZKAccountFactory | [`0x438c160C67875547cD40D7dc89db1Fe351d51a22`](https://robinhoodchain.blockscout.com/address/0x438c160C67875547cD40D7dc89db1Fe351d51a22) |
| LatchMLDSAProofVerifier | [`0x51ff6502B4eE36013808caD93A1855Ed21fE9F08`](https://robinhoodchain.blockscout.com/address/0x51ff6502B4eE36013808caD93A1855Ed21fE9F08) |
| SP1VerifierGroth16 v6.1.0 | [`0x359654101a6ac2134CFFbbF110B930438a0DfBe8`](https://robinhoodchain.blockscout.com/address/0x359654101a6ac2134CFFbbF110B930438a0DfBe8) |

The ZK account contracts (added 2026-12-15, mainnet only) are verified on Sourcify too, with the
`LatchZKAccount` implementation `0x0875E755576c527B59Ae71308e864dec39067D36`. Their end-to-end run is in
[`contracts/deployments/e2e-zk-4663.json`](contracts/deployments/e2e-zk-4663.json).

The deployment cost 8,872,525 gas (0.000178 ETH); the v2 contracts added 2,545,978 gas (0.000051 ETH). An end-to-end run the same day
([`contracts/deployments/e2e-4663.json`](contracts/deployments/e2e-4663.json)) made 9 transactions (41,860,556 gas,
0.000843 ETH). It created a post-quantum account, a hybrid account and a 1-hour controller; paid out of the account
with an ML-DSA-44 signature and out of the hybrid with ML-DSA-44 plus SLH-DSA; queued a controller operation; confirmed
by simulation that a wrong key, a payment over the daily limit and an early execute are refused; and
[executed the operation](https://robinhoodchain.blockscout.com/tx/0x5b667d7dca65b1659e1bc0a71963ef89df527356b8d205edba4dc4927effb2f5)
once the hour had passed.

### Robinhood Chain testnet (chain id 46630)

| Contract | Address |
|---|---|
| MLDSA44Verifier | [`0xca16192c151d59ad4388e5cb56F8B300F3132FBe`](https://explorer.testnet.chain.robinhood.com/address/0xca16192c151d59ad4388e5cb56F8B300F3132FBe) |
| SLHDSASha2128sVerifier | [`0xe8e72FED3e61E396B755F267d0E2Bc6170BBDeb6`](https://explorer.testnet.chain.robinhood.com/address/0xe8e72FED3e61E396B755F267d0E2Bc6170BBDeb6) |
| LatchAccountFactory | [`0x3EE9DCe4a2bc8f17Eea59c0132Abf74E349b8d4f`](https://explorer.testnet.chain.robinhood.com/address/0x3EE9DCe4a2bc8f17Eea59c0132Abf74E349b8d4f) |
| LatchHybridFactory | [`0x527772B219FAeCA06bCe31bBDca05EADF126Ca53`](https://explorer.testnet.chain.robinhood.com/address/0x527772B219FAeCA06bCe31bBDca05EADF126Ca53) |
| LatchControllerFactory | [`0x07A14638CC056DA59286802C5E35375faD7C64Ca`](https://explorer.testnet.chain.robinhood.com/address/0x07A14638CC056DA59286802C5E35375faD7C64Ca) |
| LatchControllerV2Factory | [`0x0DAf6032027a1416E5E0d7f1A12711b064043BaD`](https://explorer.testnet.chain.robinhood.com/address/0x0DAf6032027a1416E5E0d7f1A12711b064043BaD) |
| LatchBatchVerifier | [`0x67aBb552a6D05F74F80421Afd085feA11E1F2934`](https://explorer.testnet.chain.robinhood.com/address/0x67aBb552a6D05F74F80421Afd085feA11E1F2934) |

Start on testnet. Test ETH comes from the [Robinhood Chain faucet](https://faucet.testnet.chain.robinhood.com).

## Measured cost

Execution gas from `forge test`, excluding the 21k base cost and calldata. The full table is on the
[evidence page](https://www.latchlabs.tech/console/evidence).

| Operation | Gas |
|---|---:|
| ECDSA `ecrecover`, for comparison | 3,000 |
| ML-DSA-44 verify, stored expanded key (what accounts use) | 2,466,646 |
| ML-DSA-44 verify from the bare 1,312-byte key | 9,326,301 |
| SLH-DSA-SHA2-128s verify | 1,031,920 |
| Account execute (transfer + call) | 2,669,558 |
| Hybrid execute | 3,739,481 |
| Controller queue | 2,603,281 |
| Create an account or controller (once) | ~10.9M |

## Quick start

<p align="center">
  <img src="docs/assets/build.jpg" alt="Cyanotype print of a drafting compass, a ruler, a small key and an hourglass" width="80%">
</p>

Requires Node 24 (see `.node-version`) and, for the contracts, [Foundry](https://getfoundry.sh).

```bash
git clone <this repository> latch && cd latch
npm install
npm run dev                 # http://localhost:3000
```

Everything runs with no environment variables: the inspector, exposure checker and status pages read public RPCs,
the assistant falls back to a labelled search mode, and paid credits stay off. Copy [.env.example](.env.example) to
`.env.local` to change any of that.

### latchkit

```bash
npx tsx cli/latchkit.ts help
npx tsx cli/latchkit.ts keygen --scheme ml-dsa-44 --out admin.latchkey.json
npx tsx cli/latchkit.ts digest account --chain 46630 --account 0x… --nonce 0 --deadline +1h --calls calls.json
npx tsx cli/latchkit.ts sign admin.latchkey.json 0x<digest>     # shows the ten words first
npx tsx cli/latchkit.ts inspect 0x<contract> --network mainnet
```

### Contracts

`contracts/` is a Foundry project (solc 0.8.28, `evm_version = paris`, forge-std as the only library). Details in
[contracts/README.md](contracts/README.md).

```bash
cd contracts && forge test                     # 138 tests: @noble/post-quantum signatures, NIST ACVP vectors, v2
LATCH_TESTNET_RPC=https://rpc.testnet.chain.robinhood.com forge test --mc SafeGuardFork   # real Safe v1.4.1, fork
node scripts/acvp-fetch.mjs                    # refresh the NIST ACVP fixtures (pinned commit)
node scripts/build-evidence.mjs                # tests + gas + sizes → src/data/evidence.json
node scripts/sync-abis.mjs                     # ABIs → src/contracts/abis.ts
```

Deploy with an encrypted keystore (keep it in the git-ignored `.keys/`), then record the result for the site:

```bash
cd contracts
forge script script/Deploy.s.sol --rpc-url https://rpc.testnet.chain.robinhood.com \
  --keystore ../.keys/<keystore> --password-file ../.keys/<keystore>.pass --broadcast
cd .. && node scripts/sync-deployments.mjs testnet
```

`script/DeployV2.s.sol` adds `LatchBatchVerifier` and `LatchControllerV2Factory` next to an existing deployment (it
re-uses the verifiers from `deployments/<chainid>.json` and writes `deployments/<chainid>-v2.json`).

Run the end-to-end script against a deployment (it reads the relayer key from stdin), and verify the source:

```bash
cast wallet decrypt-keystore <name> | npx tsx scripts/e2e-chain.ts \
  --rpc https://rpc.mainnet.chain.robinhood.com --deployments contracts/deployments/4663.json
cd contracts && forge verify-contract <address> src/LatchAccountFactory.sol:LatchAccountFactory \
  --chain 4663 --verifier sourcify --constructor-args $(cast abi-encode "f(address)" <MLDSA44Verifier>) --watch
```

## Tests

| Command | What it checks |
|---|---|
| `cd contracts && forge test` | verifiers against @noble/post-quantum signatures, tampering and the NIST ACVP sigVer vectors; accounts, hybrid, controller v1 and v2 (break-glass), Safe guard, batch verifier, factories; invariant suites in `test/invariants/` |
| `npx tsx scripts/e2e-chain.ts --rpc http://127.0.0.1:8545 --deployments contracts/deployments/31337.json --anvil` | the SDK against contracts on anvil: digest equality, ML-DSA execute, hybrid execute, controller queue and execute, refusals |
| `node scripts/e2e-browser-locks.mjs http://localhost:3201 http://127.0.0.1:8546` | the console in a real browser: key, account, payment, limit refusal, controller queue, cancel and execute (needs `playwright-core`) |
| `npx tsc --noEmit && npx eslint` | types and lint |

Every command behind a published number (tests, ACVP, gas, static analysis) is in [DEV-HANDOFF.md](DEV-HANDOFF.md). Audit preparation (not an audit): [docs/audit/](docs/audit/). A draft for an ML-DSA-44 precompile with a context string on Robinhood Chain: [docs/eips/eip-mldsa44-precompile.md](docs/eips/eip-mldsa44-precompile.md).

## Configuration

| Variable | Used for | Default |
|---|---|---|
| `NEXT_PUBLIC_APP_URL` | absolute URLs (MCP config, llms.txt, sitemap) and the sign-in domain | `http://localhost:3000` |
| `DB_PATH` | SQLite file (inspections, workspaces, probes, credits) | `data/latch.db` |
| `RH_MAINNET_RPC`, `RH_TESTNET_RPC` | server RPC override | official Robinhood RPCs, then drpc |
| `NEXT_PUBLIC_RH_MAINNET_RPC`, `NEXT_PUBLIC_RH_TESTNET_RPC` | browser RPC override | same |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | docs assistant with Claude | search mode |
| `SESSION_SECRET` (32+ characters) | wallet sign-in cookie | random per process |
| `NEXT_PUBLIC_TOKEN_ADDRESS`, `CREDITS_TREASURY` | paid credits switch on when both are set | LATCH token, no treasury |
| `RPC_ETHEREUM`, `RPC_ARBITRUM`, `RPC_BASE`, `RPC_OPTIMISM`, `RPC_AVALANCHE` | exposure checker | publicnode, then drpc |
| `NEXT_PUBLIC_REPO_URL` | "source code" and "edit this page" links | hidden |
| `LATCH_JOBS=off` | turns off the status prober and monitors | on |
| `LATCH_BACKEND_URL` | front-end-only deployment that forwards `/api/*` to this origin | off |
| `SITE_HOSTS` | extra hosts a wallet sign-in message may name, comma-separated | `NEXT_PUBLIC_APP_URL` |

### Hosting

The app is one Next.js server. It can also be split in two. On the API host (for example Railway) it keeps SQLite on
a volume (`DB_PATH=/data/latch.db`), runs the status prober and monitors, and serves `/api/mcp`; start it with
`npm run start`, health check `/api/health`. On the front-end host (for example Vercel) set `LATCH_BACKEND_URL` to the
API origin: every `/api/*` request is rewritten there, so the browser, MCP clients and the session cookie stay on one
origin, and background jobs stay off. `LATCH_BACKEND_URL` is ignored on Railway, so the two cannot loop.

## Project layout

```
contracts/          Foundry: verifiers, accounts, controller, factories, deploy script, tests, deployment records
cli/                latchkit
src/lib/latch/      SDK shared by the site and the CLI: digests, keys, keyfiles, ABIs, chains
src/lib/inspect/    authority inspector
src/lib/server/     storage, rate limits, credits, status probes, assistant
src/app/            Next.js routes: landing, console, docs, status, API and MCP
content/docs/       documentation (Markdown)
scripts/            evidence, ABI and deployment sync, end-to-end tests, secret scan
docs/spec.md        protocol: digests, contexts, interfaces
docs/audit/         audit scope, threat model, static analysis (preparation, not an audit)
docs/eips/          ML-DSA-44 precompile draft
research/           ZK verification research (not for mainnet)
```

## Token

LATCH is an ERC-20 on Robinhood Chain mainnet at
[`0x06629946F09d1ccC242a45e15836376DD45607A0`](https://robinhoodchain.blockscout.com/token/0x06629946F09d1ccC242a45e15836376DD45607A0),
the only token that is ours. Nothing in Latch needs it. Its one use on the site is a holder discount on paid credits,
which stay off until a treasury is configured. Holding it gives no power over any account or controller, and we make
no promises about its price.

## Limitations

- Not independently audited. The verifiers are tested against @noble/post-quantum and against NIST's ACVP sigVer
  vectors for the mode Latch uses (15 ML-DSA-44 + 14 SLH-DSA-SHA2-128s cases); test vectors are not a CMVP validation.
- A Safe guard freezes the Safe if its ML-DSA key is lost: removing the guard needs the co-signature too.
- Post-quantum verification costs millions of gas; creating an account costs about 11M gas, once.
- The daily limit counts native ETH only; ERC-20 transfers are not capped.
- The relaying wallet is ECDSA. It cannot authorise anything, but it can refuse to relay; any wallet can relay instead.
- Robinhood Chain itself (sequencer, bridge, L1 settlement) still uses classical cryptography.

## Contributing and security

Pull requests are welcome; read [CONTRIBUTING.md](CONTRIBUTING.md) first. Report vulnerabilities privately as described
in [SECURITY.md](SECURITY.md), never in a public issue.

## Credits

- Chain readiness data: `src/data/readiness.json`, with every source in `src/data/readiness.sources.md` (official docs,
  EIPs, BIPs, SIMDs, CIPs, NIST, DOIs).
- Logo, cyanotype prints and the README images in `docs/assets/`: generated for this project with Google Flow
  (Nano Banana). No third-party images.
- Libraries: @noble/post-quantum and @noble/hashes, viem, @scure/bip39, three.js, @modelcontextprotocol/sdk, marked and
  Next.js, all MIT.

## Licence

[MIT](LICENSE).
