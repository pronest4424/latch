---
title: Assistant
description: Ask questions about Latch and Robinhood Chain contracts in plain language; the assistant reads, it never signs.
group: Console
order: 11
---
The assistant at [/console/assistant](/console/assistant) answers questions about Latch, post-quantum signatures and the contracts you are looking at. It is meant for questions like "who can upgrade this contract?", "what does this queued op do?" or "what is the digest for this batch?".

## What it can do

The assistant works from the same read-only sources the rest of Latch uses:

- these docs,
- the [inspector](/docs/inspector), to follow who controls a contract,
- the digest and fingerprint code, to build what an account or controller expects you to sign,
- the signature check for ML-DSA-44 and SLH-DSA-SHA2-128s,
- the [readiness](/docs/readiness) dataset,
- the list of deployed verifiers and factories.

These are the same capabilities the public [MCP server](/docs/mcp) offers to outside AI agents, so an answer you get here should match what an agent gets there.

## What it cannot do

- It never sees, holds or asks for a key or a password. Do not paste a keyfile, a seed or a password into the chat; it has no use for them.
- It cannot sign, relay or send a transaction. When it builds a digest, you sign it yourself in the console or with [latchkit](/docs/latchkit), after comparing the ten-word fingerprint.
- It does not give price, investment or legal advice.

## Treat answers as a starting point

A language model can be wrong, and it can be confidently wrong. Before you act on an answer:

- check addresses and amounts against the chain or an explorer,
- rebuild any digest in [dev tools](/docs/dev-tools) or the CLI and compare fingerprints,
- read the queued calldata of a controller op yourself.

The contract is the final word. If the assistant says a call is safe and the simulation before relaying fails, believe the simulation.

## Privacy

Your questions go to our server so the model can answer them, and they may be rate limited per IP. Do not include anything you would not post in a public forum. Keys, accounts you track and workspaces stay in your browser and are not attached to your questions.
