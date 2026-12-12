# Latch

**Post-quantum keys for the contracts and treasuries on Robinhood Chain.**

The owner, upgrade and treasury keys of most Robinhood Chain contracts are secp256k1 (ECDSA) keys. A large enough
quantum computer running Shor's algorithm could recover them from public data. Latch moves that authority behind
NIST's post-quantum signatures, **ML-DSA-44 (FIPS 204)** and **SLH-DSA-SHA2-128s (FIPS 205)**, verified in full on-chain
in Solidity.

Not audited. Not affiliated with Robinhood. Nothing here is "quantum-proof": it uses the NIST
standards that are believed to resist known quantum attacks.

Token: LATCH, an ERC-20 on Robinhood Chain mainnet at [`0x06629946F09d1ccC242a45e15836376DD45607A0`](https://robinhoodchain.blockscout.com/token/0x06629946F09d1ccC242a45e15836376DD45607A0). It is the only token that is ours.
Nothing in Latch needs it; its one use on the site is a holder discount on paid credits.

## What is in the box

| Piece | What it does | Status |
|---|---|---|
| **Post-quantum account** (`LatchAccount`) | Smart account that runs a batch of calls only with an ML-DSA-44 signature. Daily ETH limit (raises wait 1 day), optional guardian recovery (1–90 days, vetoable), ERC-1271. Any wallet relays and pays gas; it has no authority. | Deployed on Robinhood Chain mainnet and testnet 2026-12-10 (addresses below); tested locally and in a browser E2E |
| **Hybrid account** (`LatchHybridAccount`) | Same, but every operation needs ML-DSA-44 **and** SLH-DSA-SHA2-128s over the same digest | same |
| **Timelocked admin controller** (`LatchController`) | Holds `owner()`, ProxyAdmin or `DEFAULT_ADMIN_ROLE`. Every change needs an ML-DSA signature, then waits a public delay (1 hour–30 days) before anyone can execute it; cancel with a signature | same |
| **Authority inspector** | Paste a Robinhood Chain address: follows owner, proxy admin (EIP-1967), AccessControl admins, Safe owners and timelocks down to the keys, and marks ECDSA keys whose public key is already on-chain | Live (RPC reads) |
| **Exposure checker** | Same idea for one address on Robinhood, Ethereum, Arbitrum, Base, OP and Avalanche | Live |
| **Chain readiness tracker** | 18 chains: signature schemes, whether users can protect funds with PQ signatures today, official proposals, all sourced | Live (dataset checked 2026-12-09) |
| **latchkit CLI + SDK** | Offline encrypted keyfiles, digests, ten-word fingerprints, sign/verify, calldata, inspect | Live |
| **MCP server** | `/api/mcp`, streamable HTTP, 10 read-only tools for AI agents | Live |
| **Console** | Keys, accounts, controllers, portfolio, workspaces + migration plans, signing lab, dev tools, evidence, assistant, credits | Live |
| **Credits** | Off-chain service credits for bulk reports and monitors; 15% off for holders of ≥ 1,000,000 tokens | Token set; paid credits stay off until a treasury address (`CREDITS_TREASURY`) is set, so bulk reports and 3 monitors are free meanwhile |

## How it fits together

```
 browser / latchkit                      Robinhood Chain
 ┌──────────────────────┐   calldata    ┌───────────────────────────────────────────┐
 │ keyfile (scrypt+GCM) │──────────────▶│ relay wallet (any ECDSA wallet, pays gas) │
 │ digest → 10 words    │               └───────────────┬───────────────────────────┘
 │ ML-DSA / SLH-DSA sig │                               ▼
 └──────────────────────┘               ┌──────────────────────────────┐   eth_call-free
                                        │ LatchAccount / Hybrid /      │   staticcall
                                        │ LatchController (policy)     │──────────────▶ MLDSA44Verifier
                                        │ nonce, limit, delay, guardian│──────────────▶ SLHDSASha2128sVerifier
                                        └──────────────────────────────┘
```

The digest format, contexts and factories are specified in [docs/spec.md](docs/spec.md). The site, the CLI, the MCP
server and the contracts all compute the same digest; `scripts/e2e-chain.ts` checks that against the contract.

## Measured cost

From `forge test` (execution gas, excludes the 21k base cost and calldata). Full table: `/console/evidence`.

| Operation | Gas |
|---|---:|
| ECDSA `ecrecover` (for comparison) | 3,000 |
| ML-DSA-44 verify, stored expanded key (what accounts use) | 2,466,646 |
| ML-DSA-44 verify from the bare 1,312-byte key | 9,326,301 |
| SLH-DSA-SHA2-128s verify | 1,031,920 |
| Account execute (transfer + call) | 2,669,558 |
| Hybrid execute | 3,739,481 |
| Controller queue | 2,603,281 |
| Create an account / controller (once) | ~10.9M |

## Run it

```bash
npm install
npm run dev                 # http://localhost:3000
```

Everything works with no environment variables: the inspector, exposure checker and status pages read public RPCs;
the assistant falls back to a labelled search mode; credits stay off. Account and controller creation need the
contracts deployed on the network you pick.

### Environment

| Variable | Needed for | Default |
|---|---|---|
| `NEXT_PUBLIC_APP_URL` | absolute URLs (MCP config, llms.txt, sitemap) | `http://localhost:3000` |
| `DB_PATH` | SQLite file (inspections, workspaces, probes, credits) | `data/latch.db` |
| `RH_MAINNET_RPC`, `RH_TESTNET_RPC` | server RPC override | official Robinhood RPCs, then drpc |
| `NEXT_PUBLIC_RH_MAINNET_RPC`, `NEXT_PUBLIC_RH_TESTNET_RPC` | browser RPC override | same |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | assistant with Claude (`claude-sonnet-5-5`) | search mode |
| `SESSION_SECRET` (32+ chars) | wallet sign-in cookie for credits | random per process |
| `NEXT_PUBLIC_TOKEN_ADDRESS`, `CREDITS_TREASURY` | token (defaults to LATCH) and treasury; both set turns paid credits on | token set, treasury off |
| `RPC_ETHEREUM`, `RPC_ARBITRUM`, `RPC_BASE`, `RPC_OPTIMISM`, `RPC_AVALANCHE` | exposure checker overrides | publicnode, then drpc |
| `NEXT_PUBLIC_REPO_URL` | "source" and "edit this page" links | hidden |
| `LATCH_JOBS=off` | disable the status prober and monitors | on |
| `LATCH_BACKEND_URL` | front-end-only deployment: forward `/api/*` to this origin (see below) | off |
| `SITE_HOSTS` | extra hosts a wallet sign-in message may name, comma-separated | `NEXT_PUBLIC_APP_URL` |

### Deploying split: Vercel front end, Railway API

The same app runs in both places. On **Railway** it is the API: SQLite on a volume (`DB_PATH=/data/latch.db`),
the status prober and monitors, `/api/mcp`. Start command `npm run start`, health check `/api/health`, Node from
`.node-version`. Set `NEXT_PUBLIC_APP_URL` to the public site and a `SESSION_SECRET`.

On **Vercel** set `LATCH_BACKEND_URL` to the Railway URL. Every `/api/*` request is then rewritten to Railway, so the
browser, MCP clients and the session cookie stay on the Vercel origin; the status page and saved reports read
through that API, and the background jobs stay off. `LATCH_BACKEND_URL` is ignored on Railway, so it cannot loop.

### latchkit

```bash
npx tsx cli/latchkit.ts help
npx tsx cli/latchkit.ts keygen --scheme ml-dsa-44 --out admin.latchkey.json
npx tsx cli/latchkit.ts digest account --chain 46630 --account 0x… --nonce 0 --deadline +1h --calls calls.json
npx tsx cli/latchkit.ts sign admin.latchkey.json 0x<digest>
npx tsx cli/latchkit.ts inspect 0x<contract> --network mainnet
```

Keyfiles (`latchkey/v1`) are identical in the browser and the CLI.

## Contracts

`contracts/` is a Foundry project (solc 0.8.28, `evm_version = paris`, no dependencies). See
[contracts/README.md](contracts/README.md).

```bash
cd contracts && forge test                     # 86 tests, including noble-signed vectors
node scripts/build-evidence.mjs                # tests + gas + sizes → src/data/evidence.json
node scripts/sync-abis.mjs                     # ABIs → src/contracts/abis.ts
```

Deploy (testnet), with an encrypted keystore in the gitignored `.keys/`:

```bash
cd contracts
forge script script/Deploy.s.sol --rpc-url https://rpc.testnet.chain.robinhood.com \
  --keystore ../.keys/evm-testnet --password-file ../.keys/evm-testnet.pass --broadcast
cd .. && node scripts/sync-deployments.mjs testnet
```

### Testnet (Robinhood Chain Testnet, chain id 46630)

Deployed 2026-12-10 from `0xB41635EA928C1E1CEcA4541a6452C716c02DE5fa`. All eight contracts are verified on Sourcify
(`match`).

| Contract | Address |
|---|---|
| MLDSA44Verifier | `0xca16192c151d59ad4388e5cb56F8B300F3132FBe` |
| SLHDSASha2128sVerifier | `0xe8e72FED3e61E396B755F267d0E2Bc6170BBDeb6` |
| LatchAccountFactory | `0x3EE9DCe4a2bc8f17Eea59c0132Abf74E349b8d4f` |
| LatchHybridFactory | `0x527772B219FAeCA06bCe31bBDca05EADF126Ca53` |
| LatchControllerFactory | `0x07A14638CC056DA59286802C5E35375faD7C64Ca` |

### Mainnet (Robinhood Chain, chain id 4663)

Deployed 2026-12-10 from `0xc3964d892062472c7f2157d0a8b26eccb0c6e2a9` (8,872,525 gas, 0.000178 ETH). No contract has
an owner, so the deployer holds no role. Source code of all eight contracts (five listed below plus the three
implementations the factories made) is verified on [Sourcify](https://repo.sourcify.dev/4663/0x11fe155Bbf83558D4d198C5eB88fDA4644d4120e)
with creation and runtime bytecode both matching. It is a `match`, not an `exact_match`, because the build drops the
CBOR metadata hash (`cbor_metadata = false`). Live checks: [/console/evidence](https://mdas-psi.vercel.app/console/evidence).

End-to-end run on mainnet the same day (`contracts/deployments/e2e-4663.json`): 9 transactions, 41,860,556 gas,
0.000843 ETH in fees. It created a post-quantum account, a hybrid account and a 1-hour controller, paid out of the
account with an ML-DSA-44 signature and out of the hybrid with ML-DSA-44 + SLH-DSA, queued a controller operation,
and confirmed by simulation that a wrong key, a payment over the daily limit and an early execute are refused.
Once the hour had passed the queued operation was executed
([`0x5b667d7d…`](https://robinhoodchain.blockscout.com/tx/0x5b667d7dca65b1659e1bc0a71963ef89df527356b8d205edba4dc4927effb2f5)).

| Contract | Address |
|---|---|
| MLDSA44Verifier | [`0xA6b0030835075dD4eCF864Cf0277Fc526d566eBF`](https://robinhoodchain.blockscout.com/address/0xA6b0030835075dD4eCF864Cf0277Fc526d566eBF) |
| SLHDSASha2128sVerifier | [`0x07CC6Ab286E3408Cf65708ce218B4C6d7316BceE`](https://robinhoodchain.blockscout.com/address/0x07CC6Ab286E3408Cf65708ce218B4C6d7316BceE) |
| LatchAccountFactory | [`0x11fe155Bbf83558D4d198C5eB88fDA4644d4120e`](https://robinhoodchain.blockscout.com/address/0x11fe155Bbf83558D4d198C5eB88fDA4644d4120e) |
| LatchHybridFactory | [`0xd8782178acC8607cE41BCD6731CfcA14cc60eEe6`](https://robinhoodchain.blockscout.com/address/0xd8782178acC8607cE41BCD6731CfcA14cc60eEe6) |
| LatchControllerFactory | [`0x63fF4312D177E5417914C305f753f9F57ECa452c`](https://robinhoodchain.blockscout.com/address/0x63fF4312D177E5417914C305f753f9F57ECa452c) |

The deployer runs it from its own keystore (`--account <name>` prompts for the password); then
`node scripts/sync-deployments.mjs mainnet`. The mainnet end-to-end run:

```powershell
cast wallet decrypt-keystore <name> | npx tsx scripts/e2e-chain.ts --rpc https://rpc.mainnet.chain.robinhood.com --deployments contracts/deployments/4663.json
node scripts/sync-deployments.mjs mainnet    # adds contracts/deployments/e2e-4663.json to the evidence page
```

Source verification (no key needed; the sync step then records the Sourcify result for the evidence page):

```bash
cd contracts
forge verify-contract <address> src/LatchAccountFactory.sol:LatchAccountFactory --chain 4663 --verifier sourcify \
  --constructor-args $(cast abi-encode "f(address)" <MLDSA44Verifier>) --watch
```

## Tests

| Command | What it checks |
|---|---|
| `cd contracts && forge test` | verifiers vs @noble/post-quantum signatures and tampering, accounts, hybrid, controller, factories, E2E |
| `npx tsx scripts/e2e-chain.ts --rpc http://127.0.0.1:8545 --deployments contracts/deployments/31337.json --anvil` | SDK → contracts on anvil: digest equality, ML-DSA execute, hybrid execute, controller queue/execute, refusals |
| `node scripts/e2e-browser-locks.mjs http://localhost:3201 http://127.0.0.1:8546` | the console in a real browser: key → account → payment → limit refusal → controller queue/cancel/execute |
| `npx tsc --noEmit && npx eslint` | types and lint |

## Data sources and licences

- Chain readiness: `src/data/readiness.json` with every source in `src/data/readiness.sources.md` (official docs,
  EIPs/BIPs/SIMDs/CIPs, NIST, DOIs), checked 2026-12-09.
- Gas, tests and sizes: generated from this repo's `forge test`.
- Chain data: live reads from Robinhood Chain RPCs (and public RPCs for other chains in the exposure checker).
- Logo (Nano Banana) and the nine cyanotype prints in `public/prints/` (Nano Banana Pro): generated for this project with
  Google Flow, cropped by script. No third-party images are used.
- Libraries: @noble/post-quantum and @noble/hashes (MIT), viem (MIT), @scure/bip39 (MIT), three.js (MIT),
  @modelcontextprotocol/sdk (MIT), marked (MIT), Next.js (MIT).

## Limitations

- Not independently audited; verifiers are tested against @noble/post-quantum, not the NIST ACVP vectors.
- Post-quantum verification costs millions of gas; creating an account costs ~11M gas once.
- The daily limit counts native ETH only.
- The relaying wallet is ECDSA. It cannot authorise anything but can refuse to relay; any wallet can relay instead.
- Robinhood Chain itself (sequencer, bridge, L1 settlement) still uses classical cryptography.

## Licence

MIT
