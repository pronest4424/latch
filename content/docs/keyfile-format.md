---
title: Keyfile format
description: The latchkey/v1 JSON file that stores an encrypted post-quantum seed, shared by the browser and the CLI.
group: Tools
order: 3
---
A Latch keyfile (`*.latchkey.json`) holds one post-quantum key, encrypted with a password. The console and
[latchkit](/docs/latchkit) read and write the same format with the same code (`src/lib/latch/keyfile.ts`), so a key
made in one opens in the other.

## Example

```json
{
  "format": "latchkey/v1",
  "scheme": "ml-dsa-44",
  "label": "treasury",
  "publicKey": "0x…",
  "keyId": "0x…",
  "createdAt": "2026-01-01T00:00:00.000Z",
  "secret": {
    "kdf": "scrypt",
    "N": 131072,
    "r": 8,
    "p": 1,
    "salt": "0x…",
    "cipher": "aes-256-gcm",
    "iv": "0x…",
    "ciphertext": "0x…",
    "tag": "0x…"
  }
}
```

## Fields

| Field | Meaning |
|---|---|
| `format` | Always `latchkey/v1` |
| `scheme` | `ml-dsa-44` or `slh-dsa-sha2-128s` |
| `label` | Optional name you chose |
| `publicKey` | Hex public key: 1312 bytes for ML-DSA-44, 32 bytes for SLH-DSA-SHA2-128s |
| `keyId` | `keccak256(publicKey)`, the same value contracts report as `keyHash()` |
| `createdAt` | ISO-8601 time of creation |
| `secret.kdf`, `N`, `r`, `p`, `salt` | scrypt parameters and a random 16-byte salt |
| `secret.cipher`, `iv` | AES-256-GCM with a random 12-byte IV |
| `secret.ciphertext`, `tag` | The encrypted seed and the 16-byte GCM tag, stored separately |

## What is encrypted

Only the seed: 32 bytes for ML-DSA-44, 48 bytes for SLH-DSA-SHA2-128s. Key generation from a seed is deterministic,
so the seed is enough to rebuild the full key pair. The expanded secret key is never written to disk.

## How it is encrypted

1. The password is normalized to Unicode NFKC and run through scrypt with N = 2^17, r = 8, p = 1 to get a 32-byte key.
2. The seed is encrypted with AES-256-GCM. The additional authenticated data is the text `<scheme>:<publicKey in
   lowercase hex>`, so changing the scheme or the public key in the file makes decryption fail.
3. After decrypting, the reader regenerates the key pair from the seed and checks it matches `publicKey`. A mismatch
   is an error, never a silent wrong key.

scrypt at these settings takes a noticeable moment and about 128 MB of memory on purpose: it slows down anyone
guessing passwords for a stolen file.

## Rules

- Passwords must be at least 12 characters. Use a long passphrase; the file can be copied and attacked offline.
- A wrong password and a tampered file give the same error.
- Keyfiles never go to the server. The console keeps them in your browser storage; the CLI keeps them where you put
  them.
- Back up the file and the password separately. Losing either loses the key. A guardian (see
  [Recovery and limits](/docs/recovery-and-limits)) is the only way back into an account whose key is gone.

## Reading one without the password

The public parts need no password: `latchkit show <file>` prints the scheme, key id and public key, which is all you
need to predict an account address or check a signature.
