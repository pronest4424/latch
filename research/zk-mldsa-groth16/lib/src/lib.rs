//! ML-DSA-44 verification exactly the way Latch signs, plus the public-value encoding that the
//! SP1 guest commits and `LatchMLDSAProofVerifier.sol` (contracts/src/verifiers) recomputes.
//!
//! Latch signs with FIPS 204 ML-DSA-44 in the *external / pure* interface:
//!   - the "message" M is a 32-byte digest (the account/controller operation hash),
//!   - the context string is `b"latch/v1"`,
//!   - M' = 0x00 || len(ctx) || ctx || M   (FIPS 204, Algorithm 3, step 5).
//!
//! This crate is `no_std` and has no allocator requirement, so the same code runs natively
//! (tests, bench) and inside the SP1 RISC-V guest.
//!
//! ## Public values (what the proof commits to)
//!
//! Exactly 96 bytes, identical to Solidity `abi.encode(bytes32 pkHash, bytes32 digest, bool valid)`:
//!
//! | offset | size | field                                              |
//! |--------|------|----------------------------------------------------|
//! | 0      | 32   | `keccak256(publicKey)` (Ethereum Keccak-256, not SHA3-256) |
//! | 32     | 32   | `digest` (the 32-byte message, as-is)              |
//! | 64     | 32   | `valid`: 31 zero bytes then `0x01` or `0x00`       |
//!
//! The context string is not committed: it is fixed inside the guest, so the program
//! verification key (vkey) binds it.

#![no_std]
#![forbid(unsafe_code)]

use fips204::ml_dsa_44;
use fips204::traits::{SerDes, Verifier};
use sha3::{Digest, Keccak256};

/// ML-DSA-44 public key length in bytes (FIPS 204, Table 2).
pub const PK_LEN: usize = ml_dsa_44::PK_LEN;
/// ML-DSA-44 signature length in bytes (FIPS 204, Table 2).
pub const SIG_LEN: usize = ml_dsa_44::SIG_LEN;
/// Latch signs a 32-byte digest.
pub const DIGEST_LEN: usize = 32;
/// The FIPS 204 context string Latch uses.
pub const LATCH_CTX: &[u8] = b"latch/v1";
/// Length of the ABI-encoded public values.
pub const PUBLIC_VALUES_LEN: usize = 96;

// Compile-time guard: the sizes the brief and the Solidity side assume.
const _: () = assert!(PK_LEN == 1312 && SIG_LEN == 2420);

/// Generic FIPS 204 ML-DSA-44 verify (external interface, pure mode) over arbitrary
/// message and context. Returns `false` (never panics) on malformed lengths or a bad key.
pub fn verify_mldsa44(pk: &[u8], message: &[u8], ctx: &[u8], sig: &[u8]) -> bool {
    let (Ok(pk), Ok(sig)) = (<&[u8; PK_LEN]>::try_from(pk), <&[u8; SIG_LEN]>::try_from(sig)) else {
        return false;
    };
    let Ok(pk) = ml_dsa_44::PublicKey::try_from_bytes(*pk) else {
        return false;
    };
    // `verify` itself rejects ctx longer than 255 bytes.
    pk.verify(message, sig, ctx)
}

/// Verify exactly as Latch does on-chain: 32-byte digest as the message, ctx = "latch/v1".
pub fn verify_latch(pk: &[u8], digest: &[u8; DIGEST_LEN], sig: &[u8]) -> bool {
    verify_mldsa44(pk, digest, LATCH_CTX, sig)
}

/// Ethereum Keccak-256 (the original Keccak padding, as Solidity `keccak256`).
pub fn keccak256(data: &[u8]) -> [u8; 32] {
    Keccak256::digest(data).into()
}

/// The values a proof commits to.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PublicValues {
    pub pk_hash: [u8; 32],
    pub digest: [u8; DIGEST_LEN],
    pub valid: bool,
}

impl PublicValues {
    /// What the guest computes: hash the key, verify, record the result.
    pub fn compute(pk: &[u8], digest: &[u8; DIGEST_LEN], sig: &[u8]) -> Self {
        Self { pk_hash: keccak256(pk), digest: *digest, valid: verify_latch(pk, digest, sig) }
    }

    /// `abi.encode(bytes32, bytes32, bool)`.
    pub fn abi_encode(&self) -> [u8; PUBLIC_VALUES_LEN] {
        let mut out = [0u8; PUBLIC_VALUES_LEN];
        out[0..32].copy_from_slice(&self.pk_hash);
        out[32..64].copy_from_slice(&self.digest);
        out[95] = self.valid as u8;
        out
    }

    /// Strict decode: exactly 96 bytes and a canonical bool word.
    pub fn abi_decode(bytes: &[u8]) -> Option<Self> {
        if bytes.len() != PUBLIC_VALUES_LEN || bytes[64..95].iter().any(|b| *b != 0) || bytes[95] > 1 {
            return None;
        }
        let mut pk_hash = [0u8; 32];
        let mut digest = [0u8; 32];
        pk_hash.copy_from_slice(&bytes[0..32]);
        digest.copy_from_slice(&bytes[32..64]);
        Some(Self { pk_hash, digest, valid: bytes[95] == 1 })
    }
}

#[cfg(test)]
mod unit {
    use super::*;

    #[test]
    fn keccak_empty_matches_ethereum() {
        // keccak256("") as returned by Solidity / every Ethereum client.
        let expect = [
            0xc5, 0xd2, 0x46, 0x01, 0x86, 0xf7, 0x23, 0x3c, 0x92, 0x7e, 0x7d, 0xb2, 0xdc, 0xc7, 0x03, 0xc0, 0xe5,
            0x00, 0xb6, 0x53, 0xca, 0x82, 0x27, 0x3b, 0x7b, 0xfa, 0xd8, 0x04, 0x5d, 0x85, 0xa4, 0x70,
        ];
        assert_eq!(keccak256(b""), expect);
    }

    #[test]
    fn public_values_roundtrip_and_strictness() {
        let pv = PublicValues { pk_hash: [7u8; 32], digest: [9u8; 32], valid: true };
        let enc = pv.abi_encode();
        assert_eq!(enc[95], 1);
        assert!(enc[64..95].iter().all(|b| *b == 0));
        assert_eq!(PublicValues::abi_decode(&enc), Some(pv));
        let mut bad = enc;
        bad[95] = 2;
        assert_eq!(PublicValues::abi_decode(&bad), None);
        let mut bad = enc;
        bad[70] = 1;
        assert_eq!(PublicValues::abi_decode(&bad), None);
        assert_eq!(PublicValues::abi_decode(&enc[..95]), None);
    }

    #[test]
    fn wrong_lengths_are_false_not_panic() {
        assert!(!verify_mldsa44(&[0u8; 10], b"", b"", &[0u8; SIG_LEN]));
        assert!(!verify_mldsa44(&[0u8; PK_LEN], b"", b"", &[0u8; 10]));
        assert!(!verify_mldsa44(&[0u8; PK_LEN], b"", &[0u8; 256], &[0u8; SIG_LEN]));
    }
}
