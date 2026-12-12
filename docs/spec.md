# Latch protocol spec (v1)

Single source of truth for the contracts (`contracts/`), the SDK (`src/lib/latch/`), the CLI (`cli/`), the
site and the MCP server. If code disagrees with this file, the code is wrong.

## Schemes

| Name | Standard | Public key | Signature | Library (off-chain) |
|---|---|---|---|---|
| ML-DSA-44 | NIST FIPS 204 (Aug 2024), pure mode with context | 1312 B | 2420 B | `@noble/post-quantum` `ml_dsa44` |
| SLH-DSA-SHA2-128s | NIST FIPS 205 (Aug 2024), pure mode with context | 32 B | 7856 B | `@noble/post-quantum` `slh_dsa_sha2_128s` |

- Context string for every Latch signature: ASCII `latch/v1` (8 bytes). FIPS 204/205 pure mode signs
  `M' = 0x00 || len(ctx) || ctx || M`.
- The message `M` is always the 32-byte operation digest below (raw bytes, not hex).
- Off-chain: `ml_dsa44.sign(digest, secretKey, { context })`, `ml_dsa44.verify(sig, digest, publicKey, { context })`
  (same for `slh_dsa_sha2_128s`).
- On-chain verifiers are full FIPS implementations (no "Keccak variant"): a signature made by the noble library
  must verify on-chain byte for byte, and every tampered byte must fail.

## Encoding

All digests are `keccak256(abi.encode(...))` with the field order below. `TAG_*` are `keccak256` of the ASCII string.

### Smart account (`LatchAccount`, `LatchHybridAccount`)

```
struct Call { address target; uint256 value; bytes data; }

callsHash = keccak256(abi.encode(calls))            // calls: Call[]
digest    = keccak256(abi.encode(
    TAG_ACCOUNT,        // keccak256("latch.account.v1")
    block.chainid,      // uint256
    address(account),   // address
    nonce,              // uint256, sequential, starts at 0
    deadline,           // uint64 unix seconds; tx reverts after it
    callsHash           // bytes32
))
```

- `execute(Call[] calls, uint64 deadline, bytes sig)` (ML-DSA account) — anyone may submit (the relayer pays gas,
  has no other power). Verifies, increments nonce, runs the calls in order, reverts all on any failure.
- Hybrid: `execute(Call[] calls, uint64 deadline, bytes mldsaSig, bytes slhSig)`; both must verify over the same digest.
- Key rotation and any admin change happen only through a self-call (`target == address(this)`) inside `execute`.
- ERC-1271: `isValidSignature(bytes32 hash, bytes sig)` returns `0x1626ba7e` when `sig` verifies over
  `keccak256(abi.encode(TAG_1271, block.chainid, address(this), hash))`, `TAG_1271 = keccak256("latch.erc1271.v1")`.
  Hybrid: `sig = abi.encode(bytes mldsaSig, bytes slhSig)`.
- Setup (factory `create` and the proxy's one-time `initialize`): `(pk, guardian, recoveryDelay, dailyLimit, salt)`;
  hybrid `(mldsaPk, slhPk, guardian, recoveryDelay, dailyLimit, salt)`. `guardian = address(0)` disables recovery.
  CREATE2 salt = `keccak256(abi.encode(keccak256(pk), guardian, recoveryDelay, dailyLimit, salt))`
  (hybrid: `keccak256(abi.encode(keccak256(mldsaPk), slhPk, guardian, recoveryDelay, dailyLimit, salt))`), so the
  address is bound to the key and the whole setup. `create` is idempotent (returns the existing account).
- Daily native-ETH limit: `dailyLimit` (0 = unlimited) caps the sum of `value` over all calls of one `execute`,
  counted per UTC day (`block.timestamp / 1 days`). Only native ETH is counted: ERC-20 / NFT transfers are NOT.
  Exceeding reverts `DailyLimitExceeded(requested, remaining)`; `remainingToday()` (max uint256 when unlimited).
  `setDailyLimit(newLimit)` (self-call): lowering applies at once; raising (incl. to 0 = unlimited) is scheduled
  with `eta = now + 1 day` and applied by anyone with `applyDailyLimit()` after `eta`; `cancelDailyLimit()`
  (self-call) drops it; any new `setDailyLimit` replaces a pending raise. Events `DailyLimitChanged(old, new)`,
  `DailyLimitScheduled(newLimit, eta)`, `DailyLimitCancelled(limit)`.
- Guardian recovery: the guardian (any address, e.g. a Safe) calls `initiateRecovery(newPk)` (hybrid:
  `initiateRecovery(newMldsaPk, newSlhPk)`); after `recoveryDelay` (1 day .. 90 days) anyone calls
  `executeRecovery()`, which installs the key and advances the nonce. The account vetoes with a signed self-call
  `cancelRecovery()`. `setGuardian(guardian, recoveryDelay)` (self-call) also clears a pending recovery. Events
  `GuardianChanged`, `RecoveryInitiated(guardian, newKeyHash, eta)`, `RecoveryExecuted(newKeyHash)`,
  `RecoveryCancelled(newKeyHash)`.
- A key change (rotation or recovery) does not add a field to the digest: signatures over the old key fail against
  the new public key, and the nonce has advanced.
- One-call read for the site: `accountState() returns (uint256 nonce, uint256 dailyLimit, uint256 spentToday,
  uint256 pendingLimit, uint64 pendingLimitEta, address guardian, uint64 recoveryDelay, bytes32
  pendingRecoveryKeyHash, uint64 recoveryEta)`; hybrid adds `slhPublicKey()` and `pendingRecoverySlhPublicKey()`.

### Timelocked admin controller (`LatchController`)

```
opId   = keccak256(abi.encode(target, value, keccak256(data), salt))
digest = keccak256(abi.encode(
    TAG_CONTROLLER,     // keccak256("latch.controller.v1")
    block.chainid,
    address(controller),
    nonce,              // uint256, sequential, consumed by queue AND cancel
    action,             // uint8: 1 = QUEUE, 2 = CANCEL
    opId
))
```

- `queue(target, value, data, salt, sig)` — anyone may submit; needs an ML-DSA signature. Sets
  `eta = block.timestamp + delay`. Emits `Queued(opId, target, value, data, salt, eta)` (data in the event so anyone
  can read the pending change in public).
- `execute(target, value, data, salt)` — anyone, once `block.timestamp >= eta` and before `eta + GRACE`
  (`GRACE = 14 days`). Then the op is done and cannot run again.
- `cancel(opId, sig)` — needs an ML-DSA signature with action CANCEL.
- `delay` bounds: `MIN_DELAY = 1 hours`, `MAX_DELAY = 30 days`. Changing `delay` or rotating the key is itself a
  queued op on `target == address(controller)` (so it waits the current delay too).
- The controller becomes `owner` / `DEFAULT_ADMIN_ROLE` / ProxyAdmin owner of the contracts it protects.

### Break-glass pause (`LatchControllerV2`)

`LatchControllerV2` is `LatchController` plus a cold ML-DSA-44 key (off until set with the self op
`setColdKey(pk)`; empty bytes clears it; the main key is refused). The cold key can only make the controller call
`pause()` (`0x8456cb59`, no arguments, no value) on a target, without the timelock:

```
digest = keccak256(abi.encode(
    TAG_CONTROLLER,     // keccak256("latch.controller.v1"), same tag as v1
    block.chainid,
    address(controller),
    breakGlassNonce,    // uint256, separate from the queue/cancel nonce
    uint8(3),           // ACTION_BREAK_GLASS_PAUSE
    target              // address
))
```

- `breakGlassPause(target, coldSig)` — anyone may submit. Reverts if the target has no code or its `pause()` reverts;
  the nonce only advances on success. Emits `BreakGlassPauseExecuted(target, nonce, digest)`.
- Storage is appended after v1's; v1 is unchanged.

### Safe guard (`LatchSafeGuard`)

A Safe v1.3/v1.4 transaction guard bound to one Safe and one ML-DSA-44 key (fixed at construction):

```
inner  = keccak256(abi.encode(safeTxHash, executor))   // executor = msg.sender of execTransaction
digest = keccak256(abi.encode(
    keccak256("latch.safe.guard.v1"),
    block.chainid,
    address(guard),
    address(safe),
    safeNonce,          // the nonce the Safe transaction uses
    inner
))
signatures = ownerSignatures || abi.encode(mldsaSig)  // 0x20 || 2420 || sig || 12 zero bytes
```

Each digest is accepted once. Removing the guard is itself a guarded Safe transaction.

### Human check: 10-word fingerprint

`fingerprint(digest)` = the first 110 bits of the 32-byte digest, split into ten 11-bit numbers, each an index
into the BIP-39 English wordlist (2048 words), joined by spaces. Used by the CLI, the site and the MCP server so a
person can compare what they are about to sign on two devices.

## Factories (CREATE2)

Accounts and controllers are ERC-1167 clones of a locked implementation, initialised in the same transaction.
Each key's public key and its 15,424-byte expanded form are stored once as contract code (about 11M gas per create),
which makes every later signature check about 3.8x cheaper (`verifyExpanded`).

- `LatchAccountFactory.create(bytes pk, address guardian, uint64 recoveryDelay, uint256 dailyLimit, bytes32 salt)`
- `LatchHybridFactory.create(bytes mldsaPk, bytes32 slhPk, address guardian, uint64 recoveryDelay, uint256 dailyLimit, bytes32 salt)`
- `LatchControllerFactory.create(bytes pk, uint64 delay, bytes32 salt)`
- Each has `predict(...)` with the same arguments, `isDeployed(address)`, `implementation()` and `deploymentSalt(...)`.
- The CREATE2 salt is `keccak256(abi.encode(keccak256(pk), <every setup argument>, salt))`, so an address is bound to
  its key and settings: anyone may front-run a create, but only by deploying the identical account. `create` is
  idempotent and returns the existing address.

## Keyfile (`*.latchkey.json`)

```json
{
  "format": "latchkey/v1",
  "scheme": "ml-dsa-44" | "slh-dsa-sha2-128s",
  "publicKey": "0x…",
  "keyId": "0x…",            // keccak256(publicKey)
  "createdAt": "ISO-8601",
  "secret": {                // seed, never the expanded secret key
    "kdf": "scrypt", "N": 131072, "r": 8, "p": 1, "salt": "0x…",
    "cipher": "aes-256-gcm", "iv": "0x…", "ciphertext": "0x…", "tag": "0x…"
  }
}
```

ML-DSA-44 seed: 32 bytes; SLH-DSA-SHA2-128s seed: 48 bytes (`keygen(seed)` is deterministic).

## Chains

| | Chain id | RPC (default) | Explorer |
|---|---|---|---|
| Robinhood Chain mainnet | 4663 | env `RH_MAINNET_RPC` | robinhoodchain.blockscout.com |
| Robinhood Chain testnet | 46630 | `https://robinhood-testnet.drpc.org` (env `RH_TESTNET_RPC`) | testnet explorer from chain config |

Contracts compile with `evmVersion = "paris"` (testnet rejected PUSH0 when last checked).
