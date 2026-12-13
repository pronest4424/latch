---
title: Watchtower
description: Webhook and Telegram alerts when a Latch account, controller or Safe guard you watch emits an event.
group: Console
order: 7.5
---
The watchtower at [/console/watchtower](/console/watchtower) sends you an alert when a contract you watch emits a Latch event. Use it to see a queued change on your controller while its delay still runs, a key recovery a guardian has started, or a break-glass pause, in time to act on it.

It reads public chain data only. It never holds a key and cannot stop, cancel or sign anything: what you do with an alert is up to you.

## Subscribe

1. Open the watchtower page, connect a browser wallet and sign the sign-in message (EIP-4361). It is the same sign-in as the [credits](/docs/credits) page: the signature proves which wallet you control and cannot move funds.
2. Pick the network and give the contract address. The server checks that a contract exists at that address on that network.
3. Give a webhook URL, a Telegram chat id, or both.
4. Keep "All events", or choose only some.

Subscriptions belong to the signed-in wallet: another wallet cannot list, pause or remove them. Each wallet can keep up to 10 subscriptions, one per address and network. The watchtower is free.

You can pause a subscription (alerts queued but not yet sent are dropped), resume it, or remove it together with its delivery history.

## Events

| Event | Emitted by | What it means |
|---|---|---|
| `Queued` | Controller | A change was queued. It can run once the delay has passed. |
| `Executed` | Controller | A queued change ran. |
| `Executed` | Account | The account ran a signed batch of calls. |
| `Cancelled` | Controller | A queued change was cancelled. |
| `DelayChanged` | Controller | The controller's delay changed. |
| `KeyRotated` | Account, controller, Safe guard | The ML-DSA-44 key was replaced. |
| `SlhKeyRotated` | Hybrid account | The SLH-DSA key was replaced. |
| `GuardianChanged` | Account | The recovery guardian or its delay changed. |
| `RecoveryInitiated` | Account | The guardian started a key recovery. |
| `RecoveryExecuted` | Account | A key recovery completed: the account has a new key. |
| `RecoveryCancelled` | Account | A pending key recovery was cancelled. |
| `DailyLimitScheduled`, `DailyLimitChanged`, `DailyLimitCancelled` | Account | A daily limit change was scheduled, took effect or was cancelled. |
| `ColdKeySet` | Controller v2 | The break-glass cold key was set, rotated or cleared. |
| `BreakGlassPauseExecuted` | Controller v2 | The cold key called `pause()` on a target without waiting for the delay. |
| `GuardConsumed` | Safe guard | The guard accepted an ML-DSA-44 co-signature for a Safe transaction. |

The event filter matches by name, so `Executed` covers both the account and the controller event. [`LatchControllerV2`](/docs/latch-controller-v2) is on mainnet and testnet and a [`LatchSafeGuard`](/docs/latch-safe-guard) is deployed per Safe; their events are included.

## How it reads the chain

Every 30 seconds the server asks the RPC for the logs of every watched address, 20 blocks behind the newest block (about two seconds on Robinhood Chain), and records each matching log once. A subscription gets events from the block where it was made onwards; nothing older is sent. If the server was down, it catches up on the next passes, up to 200,000 blocks per pass, so alerts arrive late rather than not at all.

Recorded events and finished deliveries are kept for 30 days.

## Webhooks

The URL must use `https` on the standard port (443) and name a public host. Addresses on private, loopback, link-local or other reserved ranges are refused, when you subscribe and again on every send, and redirects are not followed.

Each alert is a `POST` with a JSON body:

```json
{
  "version": 1,
  "id": "wt_42",
  "subscription": "kQ3x0dPq9Lr2",
  "network": "mainnet",
  "chainId": 4663,
  "address": "0x...",
  "event": "Queued",
  "signature": "Queued(bytes32,address,uint256,bytes,bytes32,uint64)",
  "args": { "opId": "0x...", "target": "0x...", "value": "0", "data": "0x...", "salt": "0x...", "eta": "1797000000" },
  "blockNumber": "136436663",
  "blockHash": "0x...",
  "txHash": "0x...",
  "logIndex": 3,
  "explorerUrl": "https://robinhoodchain.blockscout.com/tx/0x...",
  "observedAt": "2026-12-13T10:00:00.000Z"
}
```

Numbers that can be large (`value`, `eta`, `blockNumber`) are strings. The values above are placeholders.

Three headers come with it:

| Header | Content |
|---|---|
| `x-latch-delivery` | The delivery id, the same as `id` in the body. The same alert can arrive more than once; drop ids you have seen. |
| `x-latch-timestamp` | Unix time in seconds when this attempt was signed. |
| `x-latch-signature` | `sha256=` and the hex HMAC-SHA256 of `timestamp + "." + body`, keyed with your signing secret. |

The signing secret (it starts with `whsec_`) is shown once, when you subscribe. Save it then. The server keeps it to sign alerts and never shows it again; to get a new one, remove the subscription and subscribe again.

Check every alert before you trust it:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

// rawBody: the request body exactly as received, before JSON.parse.
export function verifyLatchWebhook(rawBody, headers, secret) {
  const ts = headers["x-latch-timestamp"];
  const sig = headers["x-latch-signature"] ?? "";
  if (!ts || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false; // older than 5 minutes
  const want = "sha256=" + createHmac("sha256", secret).update(`${ts}.${rawBody}`).digest("hex");
  return sig.length === want.length && timingSafeEqual(Buffer.from(sig), Buffer.from(want));
}
```

An answer with a 2xx status within 8 seconds counts as delivered. Anything else is retried after 30 seconds, then 1, 2, 4, 8, 16 and 32 minutes. After 8 failed attempts the alert is marked failed, with the last error shown on the page.

## Test inbox

No receiver yet? **Make a test inbox** on the watchtower page. It is a webhook URL on this site
(`https://www.latchlabs.tech/api/watchtower/inbox/<id>`): use it as the webhook of a subscription, and every alert it
receives shows on the page within 3 seconds of arriving, with the contract, the transaction, the block, the delivery id
and the JSON exactly as it was sent.

The inbox keeps an alert only when its `x-latch-signature` checks out against the secret of one of your own
subscriptions that sends to that inbox, with a timestamp within five minutes. Anything else is refused (401) and not
stored, so the URL cannot be used to store other data. Up to 3 inboxes per wallet; each keeps its newest 50 alerts for
7 days. Removing an inbox makes the subscriptions that send to it fail to deliver; point them at your own receiver.

## Telegram

Telegram alerts work only when the server's operator has set up a bot. Start a chat with that bot (or add it to your group) first, then give the chat id: a number for a person or group (groups start with `-100`), or `@channelname` for a public channel where the bot can post. The message is plain text: the event, the network, the contract, the block and an explorer link.

## Delivery status

The page lists the newest events sent to your subscriptions, with one mark per channel:

| Mark | Meaning |
|---|---|
| Sent | The webhook answered 2xx, or Telegram accepted the message. |
| Waiting | Queued for the next pass. |
| Retrying | An attempt failed; the next one is scheduled. |
| Failed | 8 attempts failed, or the subscription was paused or removed before it could be sent. |

Delivery is at least once: a timeout after your server already handled an alert leads to a repeat with the same delivery id.

## For operators

The backend runs the watchtower in its own job loop, every 30 seconds, next to the status prober and monitors. `LATCH_JOBS=off` turns it off in that process. An outside scheduler can run one pass with `POST /api/watchtower/tick`, sending `WATCHTOWER_TICK_SECRET` in the `x-latch-tick-secret` header (or as `Authorization: Bearer <secret>`); with no secret set, that route is off. Passes never overlap. `TELEGRAM_BOT_TOKEN` switches on the Telegram channel; the token never appears in stored errors.

The database keeps, per subscription: the wallet, network, address, the webhook URL and its signing secret, the Telegram chat id, the event filter and the delivery log. The API never returns a full webhook URL or a secret, only the URL's origin and the last characters of its path.

## Limits

- Alerts are only as timely as the server and the RPC. If either is down, alerts are late. Do not rely on a single alert path for something that must not be missed.
- 20 blocks of confirmation guard against short reorganisations, not deep ones.
- Latch contracts are not audited.
