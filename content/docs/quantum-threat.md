---
title: The quantum threat to ECDSA keys
description: Why a large quantum computer could take ECDSA keys, what is known about the cost, and why exposed keys matter now.
group: Start
order: 2
---
No quantum computer today can recover an ECDSA private key. The reason to act early is that the data an attacker
would need is already public, and moving keys that control contracts takes time. This page sets out what is known,
with a source for each claim.

## The algorithm already exists

In 1994 Peter Shor described quantum algorithms for factoring integers and computing discrete logarithms in a number
of steps polynomial in the input size
([Shor, FOCS 1994](https://doi.org/10.1109/SFCS.1994.365700);
[extended version, arXiv:quant-ph/9508027](https://arxiv.org/abs/quant-ph/9508027)). ECDSA's security rests on the
elliptic-curve discrete-logarithm problem, so a large, fault-tolerant quantum computer running Shor's algorithm could
compute a private key from its public key.

## How big the machine would have to be

Estimates have come down over time.

- Roetteler, Naehrig, Svore and Lauter (2017) gave upper bounds for an elliptic curve over an n-bit prime field of
  at most 9n + 2⌈log₂(n)⌉ + 10 logical qubits, and concluded that elliptic-curve cryptography is an easier target
  than RSA at comparable classical security
  ([arXiv:1706.06752](https://arxiv.org/abs/1706.06752)).
- In March 2026 Google Quantum AI reported two circuits for the 256-bit elliptic-curve problem: one with fewer than
  1,200 logical qubits and 90 million Toffoli gates, one with fewer than 1,450 logical qubits and 70 million Toffoli
  gates. They estimate these could run in a few minutes on a superconducting machine with fewer than 500,000 physical
  qubits ([Google Research blog](https://research.google/blog/safeguarding-cryptocurrency-by-disclosing-quantum-vulnerabilities-responsibly/);
  [paper, arXiv:2603.28846](https://arxiv.org/abs/2603.28846)).

These are resource estimates, not a date. Nobody has built such a machine.
[ethereum.org](https://ethereum.org/en/roadmap/future-proofing/) states that no quantum computer can break Ethereum's
cryptography today, and lists account signatures (ECDSA) among the parts that need a post-quantum upgrade.

## Why exposed keys matter today

An Ethereum-style address is the last 20 bytes of the Keccak-256 hash of the public key, and anyone holding a
signature can derive the signer's public key
([ethereum.org, accounts](https://ethereum.org/en/developers/docs/accounts/)). So the first transaction an address
sends publishes its public key, and blocks are permanent. Every Safe owner, deployer and admin key that has ever sent
a transaction is in that state. An attacker does not need to act now: the list of exposed keys and the contracts each
one controls can be built today and used later.

For a contract, the damage is not limited to one balance. A recovered owner or upgrade key can sign `upgradeTo`,
`transferOwnership` or a treasury transfer, and the contract cannot tell the forgery from the real owner.

## What standards bodies say

- NIST published ML-DSA (FIPS 204) and SLH-DSA (FIPS 205) on 13 August 2024. NIST states that ML-DSA is believed to
  be secure even against adversaries with a large-scale quantum computer, and that SLH-DSA is a stateless hash-based
  signature scheme based on SPHINCS+
  ([FIPS 204](https://csrc.nist.gov/pubs/fips/204/final); [FIPS 205](https://csrc.nist.gov/pubs/fips/205/final)).
- NIST IR 8547 (final, October 2026) says NIST will deprecate quantum-vulnerable digital signature algorithms,
  ECDSA and EdDSA included, after 2030 and disallow them under NIST standards after 2035
  ([NIST IR 8547](https://csrc.nist.gov/pubs/ir/8547/final);
  [PDF](https://nvlpubs.nist.gov/nistpubs/ir/2026/NIST.IR.8547.pdf), Table 2).

## What Latch does about it

Latch moves control to ML-DSA-44 and, optionally, SLH-DSA-SHA2-128s, both checked on-chain. It does not change
Robinhood Chain itself: transactions are still sent by ECDSA wallets, and a stolen relayer key can only waste its own
gas. See [keys and signatures](/docs/keys-and-signatures) for the schemes and [limitations](/docs/limitations) for
what remains exposed.

Check one of your contracts with the [inspector](/console/inspect) to see which of its keys are already public.
