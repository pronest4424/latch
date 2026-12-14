//! Native tests against Latch's real fixtures (read in place from the main contracts project,
//! never copied or modified):
//!   - contracts/test/fixtures/mldsa44.json      : 16 signatures made by @noble/post-quantum, all valid
//!   - contracts/test/fixtures/acvp-mldsa44.json : 15 NIST ACVP sigVer vectors (external, pure), with expected `ok`

use latch_mldsa_zk::{
    keccak256, verify_latch, verify_mldsa44, PublicValues, DIGEST_LEN, LATCH_CTX, PK_LEN, SIG_LEN,
};
use serde_json::Value;
use std::path::PathBuf;

fn fixture(name: &str) -> Value {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../contracts/test/fixtures").join(name);
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {}: {e}", path.display()));
    serde_json::from_str(&text).unwrap()
}

fn hexfield(v: &Value, key: &str) -> Vec<u8> {
    let s = v[key].as_str().unwrap_or_else(|| panic!("missing field {key}"));
    hex::decode(s.trim_start_matches("0x")).unwrap()
}

struct Case {
    pk: Vec<u8>,
    msg: Vec<u8>,
    ctx: Vec<u8>,
    sig: Vec<u8>,
}

fn case(v: &Value) -> Case {
    Case { pk: hexfield(v, "pk"), msg: hexfield(v, "msg"), ctx: hexfield(v, "ctx"), sig: hexfield(v, "sig") }
}

fn latch_cases() -> Vec<Case> {
    let j = fixture("mldsa44.json");
    let n = j["count"].as_u64().unwrap() as usize;
    let cases: Vec<Case> = j["cases"].as_array().unwrap().iter().map(case).collect();
    assert_eq!(cases.len(), n);
    cases
}

#[test]
fn noble_fixtures_all_verify() {
    let cases = latch_cases();
    assert_eq!(cases.len(), 16);
    for (i, c) in cases.iter().enumerate() {
        assert_eq!(c.pk.len(), PK_LEN, "case {i} pk length");
        assert_eq!(c.sig.len(), SIG_LEN, "case {i} sig length");
        assert!(verify_mldsa44(&c.pk, &c.msg, &c.ctx, &c.sig), "noble case {i} should verify");
    }
}

#[test]
fn latch_shaped_fixtures_verify_and_commit() {
    // The cases shaped exactly like a Latch signature: ctx "latch/v1" and a 32-byte message.
    let cases = latch_cases();
    let mut n = 0;
    for (i, c) in cases.iter().enumerate() {
        if c.ctx != LATCH_CTX || c.msg.len() != DIGEST_LEN {
            continue;
        }
        n += 1;
        let digest: [u8; 32] = c.msg.as_slice().try_into().unwrap();
        assert!(verify_latch(&c.pk, &digest, &c.sig), "latch case {i}");
        let pv = PublicValues::compute(&c.pk, &digest, &c.sig);
        assert!(pv.valid);
        assert_eq!(pv.pk_hash, keccak256(&c.pk));
        assert_eq!(pv.digest, digest);
        assert_eq!(PublicValues::abi_decode(&pv.abi_encode()), Some(pv));
    }
    println!("latch-shaped cases (ctx=latch/v1, 32-byte msg): {n}");
    assert!(n >= 2, "expected at least two Latch-shaped cases, got {n}");
}

#[test]
fn acvp_sigver_vectors_match_expected() {
    let j = fixture("acvp-mldsa44.json");
    assert_eq!(j["parameterSet"], "ML-DSA-44");
    let cases = j["cases"].as_array().unwrap();
    assert_eq!(cases.len() as u64, j["count"].as_u64().unwrap());
    assert_eq!(cases.len(), 15);
    let (mut ok_true, mut ok_false) = (0, 0);
    for v in cases {
        let c = case(v);
        let expect = v["ok"].as_bool().unwrap();
        let got = verify_mldsa44(&c.pk, &c.msg, &c.ctx, &c.sig);
        assert_eq!(got, expect, "ACVP tcId {} ({})", v["tcId"], v["reason"]);
        if expect {
            ok_true += 1
        } else {
            ok_false += 1
        }
    }
    assert_eq!(ok_true, j["valid"].as_u64().unwrap());
    assert_eq!(ok_false, j["invalid"].as_u64().unwrap());
    println!("ACVP: {ok_true} valid accepted, {ok_false} invalid rejected");
}

fn first_latch_case() -> (Vec<u8>, [u8; 32], Vec<u8>) {
    let c = latch_cases()
        .into_iter()
        .find(|c| c.ctx == LATCH_CTX && c.msg.len() == 32)
        .expect("a latch-shaped case");
    (c.pk, c.msg.try_into().unwrap(), c.sig)
}

#[test]
fn tampered_signature_is_rejected() {
    let (pk, digest, sig) = first_latch_case();
    assert!(verify_latch(&pk, &digest, &sig));
    // Flip one bit in each region of the signature: c~ (commitment hash), z, and the hint.
    for (region, at) in [("c_tilde", 5usize), ("z", 32 + 1000), ("hint", 32 + 2304 + 81)] {
        let mut bad = sig.clone();
        bad[at] ^= 0x01;
        assert!(!verify_latch(&pk, &digest, &bad), "tampered {region} accepted");
        let pv = PublicValues::compute(&pk, &digest, &bad);
        assert!(!pv.valid, "tampered {region}: public values say valid");
        assert_eq!(pv.abi_encode()[95], 0);
    }
    // Truncated / extended signature.
    assert!(!verify_latch(&pk, &digest, &sig[..SIG_LEN - 1]));
    let mut long = sig.clone();
    long.push(0);
    assert!(!verify_latch(&pk, &digest, &long));
}

#[test]
fn wrong_digest_ctx_or_key_is_rejected() {
    let (pk, digest, sig) = first_latch_case();
    let mut d2 = digest;
    d2[31] ^= 0x80;
    assert!(!verify_latch(&pk, &d2, &sig), "other digest accepted");
    assert!(!verify_mldsa44(&pk, &digest, b"latch/v2", &sig), "other ctx accepted");
    assert!(!verify_mldsa44(&pk, &digest, b"", &sig), "empty ctx accepted");
    let mut pk2 = pk.clone();
    pk2[100] ^= 0x01;
    assert!(!verify_latch(&pk2, &digest, &sig), "other key accepted");
}
