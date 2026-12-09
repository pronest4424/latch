# readiness.json: sources

All sources were checked on 2026-12-09. One line per source says what we took from it. Wording in the dataset is our own.

## Context (why this matters)

- https://csrc.nist.gov/news/2024/postquantum-cryptography-fips-approved: NIST announcement that FIPS 203, 204 and 205 were approved on Aug 13, 2024.
- https://doi.org/10.6028/NIST.IR.8547: NIST IR 8547 final (Oct 2026; 10/27/26 in the CSRC history). Table 2 and Sec. 4.1.1 say all quantum-vulnerable signatures are deprecated after 2030 and disallowed after 2035. The text also says NIST "is developing" a Falcon-derived FIPS.
- https://csrc.nist.gov/pubs/ir/8547/final: CSRC page with the IR 8547 history (draft 11/12/24, final 10/27/26).
- https://groups.google.com/a/list.nist.gov/g/pqc-forum/c/7z-y5qp-W2Y/m/a11CmUsuBQAJ: NIST post of 2026-09-28 (Perlner) on the new FN-DSA plan. It still speaks of producing a FIPS 206 draft.
- https://csrc.nist.gov/Presentations/2025/fips-206-fn-dsa-(falcon): NIST talk from Sept 2025 on the FIPS 206 status (background only).
- https://doi.org/10.1109/SFCS.1994.365700: Shor, "Algorithms for quantum computation: discrete logarithms and factoring", FOCS 1994. Checked through Crossref.
- https://doi.org/10.1137/S0097539795293172: Shor, SIAM J. Computing, Oct 1997, the journal version. Checked through Crossref.
- https://arxiv.org/abs/2603.28846: Babbush et al. (2026). Breaking 256-bit ECDLP needs fewer than 1,200 logical qubits and 90M Toffoli gates, or fewer than 500k physical qubits running for minutes.
- https://arxiv.org/abs/2505.15917: Gidney (2025). RSA-2048 could be factored in under a week with fewer than 1M noisy qubits. Kept as extra context; not in the JSON.
- https://doi.org/10.1007/978-3-319-70697-9_9: Roetteler, Naehrig, Svore and Lauter, ASIACRYPT 2017, an earlier ECC resource estimate. Extra context; not in the JSON.
- https://doi.org/10.1109/MSP.2018.3761723: Mosca, "Cybersecurity in an Era with Quantum Computers: Will We Be Ready?", IEEE S&P 2018, the source of the x + y > z rule. Checked through Crossref. Open preprint: https://ia.cr/2015/1075.

## Robinhood Chain

- https://docs.robinhood.com/chain: built on Arbitrum Dedicated Blockchains, with first-class ERC-4337 support. No mention of post-quantum work.
- https://docs.robinhood.com/chain/connecting: mainnet chain ID 4663, testnet 46630.

## Ethereum and EVM-wide

- https://ethereum.org/en/developers/docs/accounts/: the EOA address is the last 20 bytes of the Keccak-256 hash of the public key, and accounts use ECDSA.
- https://github.com/ethereum/consensus-specs/blob/master/specs/phase0/beacon-chain.md: validator keys and signatures are BLS12-381.
- https://pq.ethereum.org/: the EF post-quantum roadmap (I* key registry, J* precompiles, L* PQ attestations and leanVM). Accounts that never revealed a public key are not directly exposed. Updated 2026-06-27.
- https://blog.ethereum.org/2026/09/07/protocol-priorities: the EF Protocol cluster targets L1 quantum resistance by Dec 2029. "Hegota is not the PQ fork."
- https://ethereum.org/en/roadmap/future-proofing/: EIP-8141 is scheduled for Hegota. The EF goal (2026-12-02) is PQ security before the end of 2027, described as "a goal, not a confirmed upgrade date".
- https://eips.ethereum.org/EIPS/eip-8141: Frame Transaction, Draft, created 2026-01-29. The spec covers PQ and custom signature schemes.
- https://eips.ethereum.org/EIPS/eip-8081: Hegota meta. EIP-8141 is Scheduled for Inclusion and EIP-8355 was Declined.
- https://eips.ethereum.org/EIPS/eip-8051: ML-DSA verification precompile, Draft, 2025-10-15.
- https://eips.ethereum.org/EIPS/eip-8052: Falcon precompile, Draft, 2025-10-17.
- https://eips.ethereum.org/EIPS/eip-8355: ML-DSA precompiles at levels II, III and V, Draft, 2026-07-30.
- https://github.com/ZKNoxHQ/ETHFALCON: Solidity Falcon verifiers. Unaudited, marked "DO NOT USE IN PRODUCTION"; the example address points at OP Sepolia.
- https://github.com/ethereum/kohaku/tree/master/packages/pq-account: EF Kohaku PQ accounts (ML-DSA and Falcon, with hybrid k1/r1). The deployments.json lists only Sepolia, Arbitrum Sepolia and Base Sepolia.

## Bitcoin

- https://github.com/bitcoin/bips/blob/master/bip-0340.mediawiki: Schnorr signatures for secp256k1.
- https://bitcoin.org/bitcoin.pdf: proof-of-work consensus, with no validator signatures.
- https://github.com/bitcoin/bips/blob/master/bip-0360.mediawiki: P2MR, Draft, assigned 2024-12-18. It was merged into the BIPs repo on 2026-02-11 (GitHub commit history). Gives the list of long- and short-exposure outputs.
- https://github.com/bitcoin/bips/blob/master/bip-0361.mediawiki: PQ migration and legacy signature sunset, Draft, assigned 2026-02-11. Requires a "TBD Post Quantum Signature BIP".

## Solana

- https://anza.xyz/blog/solanas-post-quantum-path-in-the-ai-era: Anza, 2026-12-03. The PQ Key Registry (Phase 1) targets Mar 31, 2027 and PQ consensus targets end of 2027. A private Falcon-512 prototype ran.
- https://www.anza.xyz/blog/quantumglow-will-solana%E2%80%99s-performance-survive-quantum-computing: Quantumglow (2026-07-30). Hash-based Ax votes replace BLS.
- https://www.anza.xyz/blog/securing-solana-against-a-powerful-quantum-adversary: Anza. Ed25519 accounts and the seed-proof migration idea. Mentions quantum vaults.
- https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0326-alpenglow.md: Alpenglow uses BLS12-381 aggregate votes.
- https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0387-bls-pubkey-management-in-vote-account.md: BLS keys in vote accounts, status Activated.
- https://github.com/solana-foundation/solana-improvement-documents/pull/461: SIMD-0461 Falcon syscall, closed 2026-06-17 without merge.
- https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0579-keccak-p1600-syscall.md: SIMD-0579, status Idea.
- https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0742-increase-txv1-size-limit.md: SIMD-0742, status Draft.
- https://github.com/blueshift-gg/solana-winternitz-vault: the Winternitz vault program (truncated Keccak, 224-bit). Its program ID wntrRTssxbf1rz9RPJ4xNBbpXxfsidQJT177NN3MXhB returned no account on mainnet (our getAccountInfo check).
- Mainnet RPC check (api.mainnet-beta.solana.com): getAgGenesisCert returned an Alpenglow genesis certificate (slot 459,652,999), so Alpenglow is active.

## Arbitrum One

- https://docs.arbitrum.io/how-arbitrum-works/sequencer: how the sequencer works.
- https://x.com/Offchain/status/2128900230288654493: Offchain post "Post-Quantum Cryptography for Arbitrum", 2026-12-04 UTC (decoded from the post ID). We could not open the page directly. The content (working group, SPHINCS-family preference, DAO decides) comes from a search-index excerpt.

## Base

- https://base.org/blog/post-quantum-roadmap: Base, 2026-12-04. Q1 2027: PQ signature verification and an ecrecover deprecation timeline. H1 2027: the remaining layers. Described as "targets, not commitments".
- https://docs.base.org/base-chain/network-information/diffs-ethereum-base: Base is EVM-equivalent (L2).

## OP Mainnet

- https://optimism.io/blog/a-post-quantum-roadmap-for-the-superchain: Karl Floersch, 2026-01-14, updated 2026-11-16. ECDSA EOA transactions deprecated by Jan 2036; sequencer and batcher move to PQ.
- https://docs.optimism.io/concepts/stack/differences: OP Stack is EVM-equivalent.

## Polygon PoS

- https://polygon.technology/blog/polygon-post-quantum-readiness: Polygon, 2026-12-03. ML-DSA-65 and SLH-DSA precompiles are live on devnet, Amoy is next, and the roadmap comes in early 2027.
- https://github.com/0xPolygon/bor/pull/2516: draft PR adding precompiles 0x0113 and 0x0115. Not in any fork yet.
- https://github.com/0xPolygon/heimdall-v2/blob/develop/x/stake/types/keys.go: Heimdall-v2 validator keys are secp256k1.
- https://docs.polygon.technology/pos/architecture/heimdall_v2/introduction/: Heimdall-v2 is a Cosmos SDK and CometBFT fork.

## Avalanche C-Chain

- https://build.avax.network/docs/primary-network: the C-Chain is an EVM implementation.
- https://build.avax.network/docs/primary-network/avalanche-consensus: Snowman, repeated sub-sampled voting.
- https://build.avax.network/docs/cross-chain/avalanche-warp-messaging/deep-dive: validator BLS public keys and proof of possession on the P-Chain, used for ICM.
- https://github.com/avalanche-foundation/ACPs/pull/278: community PQ proposal (AIP-QR-001), closed 2026-02-24 without merge.

## Algorand

- https://dev.algorand.co/concepts/accounts/post-quantum/: native Falcon-1024 pqsig accounts, part of the v42 upgrade in algod v5.0.0. PQ addresses are SHA512-256 hashes.
- https://dev.algorand.co/concepts/accounts/overview/: a standard address is the Ed25519 public key.
- https://github.com/algorand/go-algorand/releases/tag/v5.0.0-stable: released 2026-08-12. Adds native Falcon-1024 account signatures.
- https://github.com/algorand/go-algorand/blob/master/config/consensus.go: v42 sets EnablePQSchemeFalcon1024 = true, and v43 inherits from v42.
- https://algorand.co/blog/technical-brief-quantum-resistant-transactions-on-algorand-with-falcon-signatures: falcon_verify (AVM v12), the first mainnet PQ transaction, Falcon state proofs, and consensus still on Ed25519 and VRF.
- Mainnet and testnet /v2/status check (algonode): last-version is the spec hash 73c43b4..., which is ConsensusV43.

## Cardano

- https://github.com/cardano-foundation/CIPs/tree/master/CIP-0019: address credentials are blake2b-224 hashes of Ed25519 keys.
- https://github.com/cardano-foundation/CIPs/tree/master/CPS-0030: settlement-layer threat model covering Ed25519, VRF, KES and Mithril BLS. Status Open.
- https://github.com/cardano-foundation/CIPs/tree/master/CPS-0027: no PQ signature builtin exists today. Status Open.
- https://github.com/cardano-foundation/CIPs/tree/master/CIP-0206: proposes ML-DSA and SLH-DSA Plutus builtins. Status Proposed, merged as a proposal 2026-12-08.

## Sui

- https://www.sui.io/blog/making-sui-quantum-ready: Sui Foundation, 2026-08-06, updated 2026-12-03. ML-DSA-65 on testnet with a mainnet target of Q1 2027; SLH-DSA vaults target H1 2027. Keys are exposed once an account transacts.
- https://github.com/MystenLabs/sui/blob/main/crates/sui-types/src/crypto.rs: AuthoritySignature = BLS12381Signature, and the user scheme list includes MLDSA65.
- https://github.com/MystenLabs/sui/blob/main/crates/sui-protocol-config/src/lib.rs: mldsa65_auth is enabled for all chains from protocol v145.
- GraphQL check (graphql.mainnet/testnet.sui.io): mainnet is on protocol 144 with mldsa65_auth=false; testnet is on 144 with true.

## Aptos

- https://aptos.dev/network/blockchain/accounts: Ed25519 is the default. Lists the other schemes; the auth key is a SHA3-256 hash.
- https://aptos.dev/move-reference/mainnet/move-stdlib/features: feature flag SLH_DSA_SHA2_128S_SIGNATURE (107).
- https://github.com/aptos-foundation/AIPs/blob/main/aips/aip-137-post-quantum-aptos-accounts-via-slh-dsa-sha2-128s.md: AIP-137, status Accepted, created 12/09/2025.
- https://github.com/aptos-labs/aptos-core/blob/main/types/src/validator_verifier.rs: validator signatures use BLS12-381.
- On-chain 0x1::features check (fullnode REST): flag 107 is true on devnet and false on testnet and mainnet.

## Starknet

- https://starkware.co/blog/starknets-quantum-edge-starks-and-native-account-abstraction/: StarkWare, 2026-07-20. Accounts are contracts with their own validation. Falcon-512 accounts are early and unaudited.
- https://starkware.co/blog/the-architecture-advantage-starknets-quantum-readiness-roadmap/: roadmap updated Nov 2026. OS config hash moved to BLAKE2 (v0.14.3, 2026-07-08). Falcon account demonstrated on mainnet in July, with no transaction hash given.
- https://docs.starknet.io/learn/protocol/cryptography: the STARK curve and ECDSA as used in Cairo.
- https://github.com/OpenZeppelin/cairo-contracts/blob/main/packages/account/src/account.cairo: the standard account stores Account_public_key and checks STARK-curve ECDSA.
- https://github.com/OpenZeppelin/cairo-pq-verifiers: Falcon-512 Cairo verifiers, "Experimental and unaudited".

## QRL

- https://docs.theqrl.org/build/fundamentals/ots-keys: each address is a Merkle tree of XMSS one-time keys, and a reused OTS index is rejected.
- https://docs.theqrl.org/build/mining/qrandomx: mainnet mining uses QRandomX, a RandomX variant (proof of work).
- https://www.theqrl.org/2/: QRL 2.0 uses ML-DSA-87, Testnet V2 is live, and there is no mainnet date.
- https://www.theqrl.org/roadmap: roadmap statuses; SLH-DSA and ZK-STARKs are planned after mainnet.

## Tezos

- https://docs.tezos.com/architecture/accounts: tz1 to tz4 addresses, reveal on first operation, and tz4 BLS accounts with aggregated attestations.
- https://octez.tezos.com/docs/protocols/025_ushuaia.html: ML-DSA-44 tz5 accounts behind tz5_account_enable, which is off by default on mainnet.
- https://spotlight.tezos.com/why-post-quantum-why-now/: A. Breitman, 2026-09-02. Ushuaia was activated 2026-06-30. PQ previewnet. Attestation aggregation depends on BLS.

## XRP Ledger

- https://xrpl.org/docs/concepts/accounts/cryptographic-keys: secp256k1 and Ed25519. Transactions include the public key. Validator ephemeral keys cannot be Ed25519.
- https://ripple.com/insights/post-quantum-readiness-on-the-xrp-ledger/: Ripple, 2026-04-20. Phased plan with full transition targeting 2028; ML-DSA proof of concept on AlphaNet.
- https://github.com/XRPLF/rippled/pull/8815: open PR adding Dilithium (ML-DSA-44) keys behind the "Quantum" amendment.

## Hedera

- https://hedera.com/blog/post-quantum-cryptography-and-blockchain/: Hedera, 2026-04-10. Accounts use ECDSA secp256k1 and Ed25519; hybrid Ed25519 + FN-DSA node signing is planned; a PQ user key type is targeted for 2027.
- https://docs.hedera.com/hedera/core-concepts/keys-and-signatures: the supported key types.
- https://github.com/hiero-ledger/hiero-consensus-node/blob/main/hapi/hedera-protobuf-java-api/src/main/proto/platform/event/gossip_event.proto: gossip event signatures use SHA384withRSA.
- https://mainnet-public.mirrornode.hedera.com/api/v1/accounts/0.0.98: example showing that account keys can be read publicly.
- HIP PRs #1103 and #1437 (hiero-ledger/hiero-improvement-proposals): both closed without merge (GitHub API).

## Not verified / left out

- Arbitrum: we could not open the Offchain Labs post itself, so its content comes from a search excerpt. Press reports dated it Dec 5.
- Solana: solana.com pages (Dec 3 "going post-quantum" post, Alpenglow page) returned HTTP 429 to us. We used Anza posts and an RPC check instead.
- Hedera: the RSA key size (3072) appears only in Hiero test-key scripts, so the JSON says just "RSA".
- Sui: the protocol v145 mainnet date is unknown.
- Starknet: no transaction hash for the mainnet Falcon demo was published.
- Algorand: the exact date v42 activated on mainnet is unknown. Mainnet is confirmed on v43 as of the check date.
