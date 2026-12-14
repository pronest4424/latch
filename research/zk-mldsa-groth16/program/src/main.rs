//! SP1 guest: verify one ML-DSA-44 signature exactly as Latch signs and commit the result.
//!
//! Inputs (read in this order from SP1Stdin, each written by the host with `stdin.write_vec`):
//!   1. public key  : 1,312 bytes
//!   2. digest      : 32 bytes (the FIPS 204 "message" M)
//!   3. signature   : 2,420 bytes
//! The context string is the constant "latch/v1" (latch_mldsa_zk::LATCH_CTX), so it is bound by the program vkey.
//!
//! Public values (96 bytes) = abi.encode(bytes32 keccak256(pk), bytes32 digest, bool valid).
//! The guest commits `valid = false` instead of panicking on a bad signature so that execution reports
//! are available for negative cases too; the on-chain wrapper only accepts proofs with `valid = true`.
//! A digest that is not exactly 32 bytes is a host bug and aborts the program (no proof can be produced).

#![no_main]
sp1_zkvm::entrypoint!(main);

use latch_mldsa_zk::{PublicValues, DIGEST_LEN};

pub fn main() {
    let pk: Vec<u8> = sp1_zkvm::io::read_vec();
    let digest: Vec<u8> = sp1_zkvm::io::read_vec();
    let sig: Vec<u8> = sp1_zkvm::io::read_vec();

    let digest: [u8; DIGEST_LEN] = digest.as_slice().try_into().expect("digest must be 32 bytes");

    println!("cycle-tracker-start: mldsa44-verify");
    let pv = PublicValues::compute(&pk, &digest, &sig);
    println!("cycle-tracker-end: mldsa44-verify");

    sp1_zkvm::io::commit_slice(&pv.abi_encode());
}
