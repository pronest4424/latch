//! Native timing: ML-DSA-44 verify (fips204 0.5.1) vs secp256k1 ecrecover (libsecp256k1 via the `secp256k1`
//! crate, and pure-Rust k256), on this machine.
//!
//! Method
//!   - release profile (opt-level 3, fat LTO, codegen-units 1; see ../Cargo.toml), single thread.
//!   - every operation is checked for the correct result once before timing.
//!   - warm-up: the operation runs for at least WARMUP_MS before sampling.
//!   - SAMPLES samples; each sample times BATCH back-to-back calls with `Instant` and divides,
//!     so the timer overhead (~tens of ns) is amortized. Inputs and outputs go through
//!     `std::hint::black_box` so the work cannot be hoisted or removed.
//!   - reported per operation: median, mean, min, p95, max and standard deviation over the samples.
//!
//! Run:  cargo run --release -p latch-mldsa-zk-bench --bin bench
//!       (optional env: SAMPLES=..., BATCH_MLDSA=..., BATCH_ECREC=...)

use fips204::ml_dsa_44;
use fips204::traits::{SerDes, Verifier};
use k256::ecdsa::{RecoveryId, Signature, SigningKey, VerifyingKey};
use latch_mldsa_zk::{keccak256, verify_latch, LATCH_CTX, PK_LEN, SIG_LEN};
use serde_json::Value;
use std::hint::black_box;
use std::path::PathBuf;
use std::time::{Duration, Instant};

const WARMUP_MS: u64 = 1000;

fn env_or(key: &str, default: usize) -> usize {
    std::env::var(key).ok().and_then(|v| v.parse().ok()).unwrap_or(default)
}

struct Stats {
    median: f64,
    mean: f64,
    min: f64,
    p95: f64,
    max: f64,
    stddev: f64,
}

fn stats(mut v: Vec<f64>) -> Stats {
    v.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let n = v.len();
    let mean = v.iter().sum::<f64>() / n as f64;
    let var = v.iter().map(|x| (x - mean) * (x - mean)).sum::<f64>() / (n as f64 - 1.0);
    let median = if n % 2 == 1 { v[n / 2] } else { (v[n / 2 - 1] + v[n / 2]) / 2.0 };
    let p95 = v[((n as f64) * 0.95).ceil() as usize - 1];
    Stats { median, mean, min: v[0], p95, max: v[n - 1], stddev: var.sqrt() }
}

/// Returns per-call microseconds for each sample.
fn measure<F: FnMut() -> bool>(name: &str, samples: usize, batch: usize, mut f: F) -> Stats {
    let warm = Instant::now();
    let mut warm_calls = 0u64;
    while warm.elapsed() < Duration::from_millis(WARMUP_MS) {
        assert!(black_box(f()));
        warm_calls += 1;
    }
    let mut per_call_us = Vec::with_capacity(samples);
    for _ in 0..samples {
        let t = Instant::now();
        for _ in 0..batch {
            // The result is asserted so a wrong (fast) path cannot slip into the numbers.
            assert!(black_box(f()));
        }
        per_call_us.push(t.elapsed().as_secs_f64() * 1e6 / batch as f64);
    }
    let s = stats(per_call_us);
    println!(
        "{name:<44} median {:>9.2} us | mean {:>9.2} | min {:>9.2} | p95 {:>9.2} | max {:>9.2} | sd {:>7.2} | {} samples x {} calls (+{} warm-up calls)",
        s.median, s.mean, s.min, s.p95, s.max, s.stddev, samples, batch, warm_calls
    );
    s
}

fn main() {
    let samples = env_or("SAMPLES", 200);
    let batch_mldsa = env_or("BATCH_MLDSA", 50);
    let batch_ecrec = env_or("BATCH_ECREC", 50);

    println!("== latch-mldsa-zk native bench ==");
    println!(
        "target: {}-{} | logical CPUs: {} | profile: {} | single-threaded",
        std::env::consts::ARCH,
        std::env::consts::OS,
        std::thread::available_parallelism().map(|n| n.get()).unwrap_or(0),
        if cfg!(debug_assertions) { "DEBUG (numbers meaningless)" } else { "release" }
    );

    // ---- ML-DSA-44 input: Latch fixture case 0 (ctx "latch/v1", 32-byte digest) ----
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../contracts/test/fixtures/mldsa44.json");
    let j: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    let c = &j["cases"][0];
    let h = |k: &str| hex::decode(c[k].as_str().unwrap().trim_start_matches("0x")).unwrap();
    let (pk, msg, ctx, sig) = (h("pk"), h("msg"), h("ctx"), h("sig"));
    assert_eq!(ctx, LATCH_CTX);
    let digest: [u8; 32] = msg.as_slice().try_into().unwrap();
    let pk_arr: [u8; PK_LEN] = pk.as_slice().try_into().unwrap();
    let sig_arr: [u8; SIG_LEN] = sig.as_slice().try_into().unwrap();
    assert!(verify_latch(&pk, &digest, &sig));
    let expanded = ml_dsa_44::PublicKey::try_from_bytes(pk_arr).unwrap();

    // ---- secp256k1 input: fixed key, recoverable signature over a 32-byte prehash ----
    let sk = SigningKey::from_bytes(&[0x11u8; 32].into()).unwrap();
    let prehash = keccak256(b"latch native bench");
    let (esig, recid): (Signature, RecoveryId) = sk.sign_prehash_recoverable(&prehash).unwrap();
    let expect_vk = *sk.verifying_key();
    let addr_of = |vk: &VerifyingKey| -> [u8; 20] {
        let p = vk.to_encoded_point(false);
        let hsh = keccak256(&p.as_bytes()[1..]);
        hsh[12..].try_into().unwrap()
    };
    let expect_addr = addr_of(&expect_vk);

    println!();
    let full = measure("ML-DSA-44 verify (decode pk + verify)", samples, batch_mldsa, || {
        let pk = ml_dsa_44::PublicKey::try_from_bytes(black_box(pk_arr)).unwrap();
        pk.verify(black_box(&digest), black_box(&sig_arr), black_box(LATCH_CTX))
    });
    let exp = measure("ML-DSA-44 verify (pre-decoded pk)", samples, batch_mldsa, || {
        black_box(&expanded).verify(black_box(&digest), black_box(&sig_arr), black_box(LATCH_CTX))
    });
    let _dec = measure("ML-DSA-44 pk decode only (try_from_bytes)", samples, batch_mldsa, || {
        black_box(ml_dsa_44::PublicKey::try_from_bytes(black_box(pk_arr))).is_ok()
    });
    let ecrec = measure("ecrecover (k256 recover_from_prehash + keccak)", samples, batch_ecrec, || {
        let vk = VerifyingKey::recover_from_prehash(black_box(&prehash), black_box(&esig), black_box(recid)).unwrap();
        addr_of(&vk) == expect_addr
    });
    let _rec = measure("k256 recover_from_prehash only", samples, batch_ecrec, || {
        VerifyingKey::recover_from_prehash(black_box(&prehash), black_box(&esig), black_box(recid)).unwrap()
            == expect_vk
    });

    // libsecp256k1 (C, via the `secp256k1` crate): what geth (cgo) and reth/revm (default) use for ecrecover.
    let secp = secp256k1::Secp256k1::verification_only();
    let compact: [u8; 64] = esig.to_bytes().into();
    let srecid = secp256k1::ecdsa::RecoveryId::try_from(recid.to_byte() as i32).unwrap();
    let ssig = secp256k1::ecdsa::RecoverableSignature::from_compact(&compact, srecid).unwrap();
    let smsg = secp256k1::Message::from_digest(prehash);
    let saddr = |pk: &secp256k1::PublicKey| -> [u8; 20] {
        let hsh = keccak256(&pk.serialize_uncompressed()[1..]);
        hsh[12..].try_into().unwrap()
    };
    let ecrec_c = measure("ecrecover (libsecp256k1 recover + keccak)", samples, batch_ecrec, || {
        let pk = secp.recover_ecdsa(black_box(smsg), black_box(&ssig)).unwrap();
        saddr(&pk) == expect_addr
    });

    println!();
    println!("ratio (median) ML-DSA-44 full verify  / ecrecover libsecp256k1 : {:.3}", full.median / ecrec_c.median);
    println!("ratio (median) ML-DSA-44 pre-decoded  / ecrecover libsecp256k1 : {:.3}", exp.median / ecrec_c.median);
    println!("ratio (mean)   ML-DSA-44 full verify  / ecrecover libsecp256k1 : {:.3}", full.mean / ecrec_c.mean);
    println!("ratio (median) ML-DSA-44 full verify  / ecrecover k256         : {:.3}", full.median / ecrec.median);
    println!("ratio (median) ML-DSA-44 pre-decoded  / ecrecover k256         : {:.3}", exp.median / ecrec.median);
}
