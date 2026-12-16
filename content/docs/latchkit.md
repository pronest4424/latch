---
title: latchkit CLI
description: The command-line tool that makes post-quantum keys, builds digests, signs them offline and prints calldata any wallet can relay.
group: Tools
order: 1
---
`latchkit` is the command-line side of Latch. It makes encrypted post-quantum keyfiles, computes the exact digest an
account or controller expects, shows the ten-word fingerprint, signs after you confirm it, and turns signatures into
calldata. Every command except `inspect` works without a network connection, so you can sign on a machine that is
never online.

It uses the same code as the site (`src/lib/latch/*`), so a keyfile made in the browser opens in the CLI and the
other way round. The source is `cli/latchkit.ts`.

## Running it

latchkit is TypeScript run with `tsx`, from a checkout of the repository:

```bash
npm install
npx tsx cli/latchkit.ts help
```

The examples below write `latchkit` for short; add an alias if you like:

```bash
alias latchkit="npx tsx cli/latchkit.ts"
```

Flags take `--name value` or `--name=value`. Any argument that expects hex (a digest, a signature, calldata, a salt)
also accepts the path of a file that contains it.

## Passwords

Commands that open a keyfile ask for the password on the terminal without echoing it. For scripts there are two
other ways, checked in this order:

1. The environment variable `LATCHKIT_PASSWORD`.
2. The first line of standard input, when stdin is not a terminal.

Passwords must be at least 12 characters. A keyfile is useless without its password and the password is useless
without the file: back up both, separately.

## Keys

```bash
latchkit keygen --scheme ml-dsa-44 --out ops.latchkey.json
latchkit keygen --scheme slh-dsa-sha2-128s --out ops-slh.latchkey.json
latchkit show ops.latchkey.json
```

- `keygen` makes a new random seed, encrypts it into a [latchkey/v1 file](/docs/keyfile-format) and prints the
  scheme and key id. The default scheme is `ml-dsa-44` and the default file name is `<scheme>.latchkey.json`. It
  refuses to overwrite an existing file unless you pass `--force`, asks for the password twice on a terminal, and
  writes the file with owner-only permissions where the OS supports it.
- `show` prints the scheme, key id, public key and its length, and the creation time. It does not need the password.

## Digests

The digest is what you sign. latchkit computes it from the same fields the contract uses; see
[Digests and fingerprints](/docs/digests-and-fingerprints).

```bash
# account: runs calls.json at the given nonce, valid for one hour
latchkit digest account --chain 46630 --account 0xYourAccount --nonce 0 --deadline +1h --calls calls.json

# controller: queue an op (or pass --op <opId> instead of target/value/data/salt)
latchkit digest controller --chain 46630 --controller 0xYourController --nonce 3 --action queue \
  --target 0xTarget --value 0 --data 0x... --salt 0x...

# controller: cancel a queued op
latchkit digest controller --chain 46630 --controller 0xYourController --nonce 4 --action cancel --op 0xOpId

# ERC-1271 signature for a 32-byte hash
latchkit digest erc1271 --chain 46630 --account 0xYourAccount --hash 0x...

latchkit fingerprint 0xDigest
```

`calls.json` is a list of calls; `value` is in wei and defaults to 0, `data` defaults to `0x`:

```json
[{ "target": "0x...", "value": "10000000000000000", "data": "0x" }]
```

`--deadline` takes unix seconds or a relative time such as `+30m`, `+1h` or `+1d`. The digest command prints the
resolved unix time: use that exact number later in `calldata`, or the signature will not match.

latchkit does not read the chain for the nonce. Read it from the account's or controller's
[status page](/docs/status-pages), from the console, or by calling `nonce()` on the contract.

## Signing and checking

```bash
latchkit sign ops.latchkey.json 0xDigest --out sig.hex
latchkit verify --pubkey ops.latchkey.json --digest 0xDigest --sig sig.hex
latchkit verify --scheme ml-dsa-44 --pubkey 0xPublicKey --digest 0xDigest --sig sig.hex
```

`sign` prints the ten-word fingerprint of the digest and asks whether it matches the other screen (the console, a
colleague's machine, the MCP tool). Only a `y` continues. Then it asks for the password, signs with context
`latch/v1` and wipes the secret key from memory. Without `--out` the signature goes to stdout. When stdin is not a
terminal it cannot ask, so pass `--yes` once you have compared the words some other way.

`verify` prints `valid` and exits 0, or prints `INVALID` and exits 2. Give `--pubkey` a keyfile to take the scheme
and key from it.

## Calldata to relay

A signature becomes calldata that any wallet can send. The wallet pays gas and has no other power.

```bash
latchkit calldata account --calls calls.json --deadline 1767225600 --sig sig.hex
latchkit calldata hybrid  --calls calls.json --deadline 1767225600 --sig mldsa.hex --slh-sig slh.hex
latchkit calldata queue   --target 0xTarget --value 0 --data 0x... --salt 0x... --sig sig.hex
latchkit calldata cancel  --op 0xOpId --sig sig.hex
latchkit calldata zk      --job job.json      # LatchZKAccount.executeWithProof, from a ready proof job
```

Send the output as the `data` of a transaction to the account or controller address, with value 0.

For a hybrid account, sign the same digest twice: once with the ML-DSA keyfile and once with the SLH-DSA keyfile.

## Reading the chain

```bash
latchkit inspect 0xContract --network testnet
latchkit inspect 0xContract --network mainnet --json
```

`inspect` follows who can change a contract down to the keys at the bottom and marks which are ECDSA keys, the same
report as the [Inspector](/docs/inspector). The default network is mainnet. RPC URLs come from `RH_MAINNET_RPC` and
`RH_TESTNET_RPC` when set.

## Other commands

| Command | Does |
|---|---|
| `random-salt` | Prints 32 random bytes as hex, for a controller op or a factory salt |
| `version` | Prints the version |
| `help` | Prints the command list |

## A full account payment

```bash
latchkit digest account --chain 46630 --account 0xAcct --nonce 0 --deadline +1h --calls pay.json
# compare the ten words with the console, then:
latchkit sign ops.latchkey.json 0xDigest --out sig.hex
latchkit calldata account --calls pay.json --deadline <printed deadline> --sig sig.hex
# send the calldata to 0xAcct from any wallet
```

## A controller change

```bash
SALT=$(latchkit random-salt)
latchkit digest controller --chain 46630 --controller 0xCtl --nonce 0 --action queue \
  --target 0xProxyAdmin --data 0x... --salt $SALT
latchkit sign ops.latchkey.json 0xDigest --out sig.hex
latchkit calldata queue --target 0xProxyAdmin --data 0x... --salt $SALT --sig sig.hex
# relay it; after the delay anyone can call execute(target, value, data, salt)
```

## A break-glass pause (LatchControllerV2)

Once, through the normal queue: install a cold key that you keep offline.

```bash
latchkit keygen --scheme ml-dsa-44 --out cold.latchkey.json
DATA=$(latchkit calldata set-cold-key --pubkey cold.latchkey.json)
SALT=$(latchkit random-salt)
latchkit digest controller --chain 46630 --controller 0xCtl --nonce 0 --action queue \
  --target 0xCtl --data $DATA --salt $SALT
latchkit sign ops.latchkey.json 0xDigest --out sig.hex
latchkit calldata queue --target 0xCtl --data $DATA --salt $SALT --sig sig.hex
# relay it; after the delay, execute(0xCtl, 0, DATA, SALT)
```

When something is wrong: sign a pause for one target with the cold key and relay it at once.

```bash
cast call 0xCtl "breakGlassNonce()(uint256)" --rpc-url https://rpc.testnet.chain.robinhood.com   # or an explorer
latchkit digest break-glass --chain 46630 --controller 0xCtl --nonce 0 --target 0xProtected
latchkit sign cold.latchkey.json 0xDigest --out pause.hex
latchkit calldata break-glass --target 0xProtected --sig pause.hex
# send the calldata to 0xCtl from any wallet
```

## A Safe transaction with LatchSafeGuard

```bash
latchkit digest safe-guard --chain 46630 --guard 0xGuard --safe 0xSafe --safe-nonce 7 \
  --executor 0xWhoWillExecute --to 0xRecipient --value 1000000000000000000
latchkit sign guard.latchkey.json 0xDigest --out cosig.hex
latchkit calldata safe-cosig --sig cosig.hex
# append the printed hex (without its 0x) to the owners' signatures, then execTransaction from 0xWhoWillExecute
```

`--safe-tx-hash` takes the hash shown in the Safe app instead of `--to`, `--value`, `--data`, which is easier for
transactions with gas refunds or a delegatecall. The co-signature only works for that executor.

## A payment with a ZK proof (LatchZKAccount)

A [ZK account](/docs/latch-zk-account) takes the same signature as any Latch account, or a proof of it. The Latch
prover makes the proof on GitHub Actions (about 40 minutes); the proof is checked on-chain before it is handed back.

```bash
latchkit digest account --chain 4663 --account 0xZkAcct --nonce 3 --deadline +24h --calls pay.json
latchkit sign ops.latchkey.json 0xDigest --out sig.hex
latchkit prove request --account 0xZkAcct --calls pay.json --deadline <printed deadline> --sig sig.hex
# prints a job id; the server checks the request on-chain first
latchkit prove status <job-id> --out job.json   # exit code 0 = ready, 3 = still running, 2 = failed
latchkit calldata zk --job job.json
# send the calldata to 0xZkAcct from any wallet (about 290,000 gas instead of about 2,570,000)
```

Pass the exact deadline that `digest account` printed, at least 2 hours ahead, and do not sign another operation for
the account until this one has run. The signed operation is public while it is proved (the prover runs in public CI);
anyone who sees it can only run exactly that operation.

Errors print as `latchkit: <message>` and exit with code 1.
