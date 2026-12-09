---
title: Keys
description: Generate, import, back up and check post-quantum keys that stay encrypted in your browser.
group: Console
order: 6
---
The keys page at [/console/keys](/console/keys) manages the post-quantum keys you sign with. Keys are made on your device, stored encrypted in this browser, and never sent to the server. The file format is the same one the [latchkit CLI](/docs/latchkit) uses, so a key can move between the two.

## Generate a key

Choose a scheme:

- **ML-DSA-44** (NIST FIPS 204). Every Latch account and controller uses it.
- **SLH-DSA-SHA2-128s** (NIST FIPS 205). The second key of a [hybrid account](/docs/hybrid-accounts).

Add an optional label and a password of at least 12 characters, typed twice. The browser draws a random seed (32 bytes for ML-DSA-44, 48 bytes for SLH-DSA-SHA2-128s), derives the key pair, and encrypts the seed with a key stretched from your password by scrypt, using AES-256-GCM. Only the encrypted seed and the public key are kept. The [keyfile format](/docs/keyfile-format) page has the details.

There is no password reset. Nobody, including us, can open a keyfile without its password.

## Import a key

Import a `*.latchkey.json` file made by the CLI or exported from another browser. It stays encrypted with the password it was made with. The page checks the format and scheme before adding it.

## The key list

For every key you see its label, scheme, creation date, key id (`keccak256` of the public key) and its key words: the ten-word [fingerprint](/docs/digests-and-fingerprints) of the key id, which you can read aloud to confirm two copies are the same key.

Health marks flag what needs attention:

- no backup downloaded yet,
- a backup older than 90 days,
- a key older than 180 days,
- how many tracked accounts or controllers use it.

Actions per key:

- **Download backup** saves the encrypted keyfile and records the date.
- **Test password** unlocks the key in memory, wipes it, and tells you whether the password is right.
- **Delete** removes it from this browser, with an extra warning if you never downloaded a backup.

## When you sign

Signing pages ask for the password, unlock the seed in memory, sign one digest with the context `latch/v1`, and overwrite the secret key bytes straight away. Before you unlock, the page shows the ten-word fingerprint of what you are about to sign so you can compare it with another screen.

## Keep in mind

Browser storage can be cleared by you, by the browser, or by an extension. Keep at least one backup file, with its password, somewhere you control and that is not this browser. See [security model](/docs/security-model) for what the encryption does and does not protect against.
