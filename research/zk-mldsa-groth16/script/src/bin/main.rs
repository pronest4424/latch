//! Host script for the Latch ML-DSA-44 SP1 program. Built and run on Linux by .github/workflows/zk-mldsa-proof.yml
//! (the SP1 toolchain does not support Windows). Written against sp1-sdk 6.10.0's blocking API
//! (same shapes as succinctlabs/sp1-project-template at d1b0924, which pins sp1-sdk 6.0.1).
//!
//!   cargo run --release -- execute                 # all Latch-shaped fixtures + a tampered one, cycle counts
//!   cargo run --release -- vkey                    # program vkey (bytes32) for LatchGroth16Verifier
//!   cargo run --release -- prove --system groth16  # proves fixture case --case, writes the Foundry fixture
//!   cargo run --release -- --input ../inputs/x.json prove --out ../proofs/x.json   # proves a given (pk, digest, sig)
//!
//! Inputs come from Latch's real fixtures (../../../contracts/test/fixtures/mldsa44.json) unless `--input` names a
//! JSON file {"pk": "0x..", "digest": "0x..", "sig": "0x.."} (paths are relative to the script directory). That is
//! how a real account operation is proven: the account's `executeDigest`, signed with ML-DSA-44 ctx "latch/v1".
//!
//! The prover comes from SP1_PROVER (cpu by default; `network` needs the `network` feature and
//! NETWORK_PRIVATE_KEY; `cuda` needs the `cuda` feature and an NVIDIA GPU).

use clap::{Parser, Subcommand, ValueEnum};
use latch_mldsa_zk::{PublicValues, LATCH_CTX};
use serde_json::{json, Value};
use sp1_sdk::{
    blocking::{ProveRequest, Prover, ProverClient},
    include_elf, Elf, HashableKey, ProvingKey, SP1Stdin,
};
use std::{path::PathBuf, time::Instant};

const ELF: Elf = include_elf!("latch-mldsa44-program");

#[derive(Parser)]
struct Cli {
    /// JSON file with {"pk", "digest", "sig"} hex strings to use instead of the fixtures.
    #[arg(long, global = true)]
    input: Option<PathBuf>,
    #[command(subcommand)]
    cmd: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// Execute (no proof) every Latch-shaped fixture case and one tampered signature; print cycle counts.
    Execute,
    /// Print the program verification key.
    Vkey,
    /// Generate a proof for one fixture case.
    Prove {
        /// Index into contracts/test/fixtures/mldsa44.json (must be ctx "latch/v1", 32-byte msg; 0 and 15 are).
        #[arg(long, default_value_t = 0)]
        case: usize,
        #[arg(long, value_enum, default_value_t = System::Groth16)]
        system: System,
        /// Where to write the Groth16 fixture (default: the Foundry fixture in ../contracts/test/fixtures).
        #[arg(long)]
        out: Option<PathBuf>,
    },
}

#[derive(Clone, Copy, ValueEnum, Debug)]
enum System {
    Core,
    Compressed,
    Groth16,
}

struct Input {
    pk: Vec<u8>,
    digest: [u8; 32],
    sig: Vec<u8>,
}

fn fixture_case(i: usize) -> Option<Input> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../contracts/test/fixtures/mldsa44.json");
    let j: Value = serde_json::from_str(&std::fs::read_to_string(path).expect("read fixtures")).unwrap();
    let c = &j["cases"][i];
    let h = |k: &str| hex::decode(c[k].as_str()?.trim_start_matches("0x")).ok();
    let (pk, msg, ctx, sig) = (h("pk")?, h("msg")?, h("ctx")?, h("sig")?);
    if ctx != LATCH_CTX || msg.len() != 32 {
        return None;
    }
    Some(Input { pk, digest: msg.try_into().unwrap(), sig })
}

fn input_file(path: &PathBuf) -> Input {
    let j: Value = serde_json::from_str(&std::fs::read_to_string(path).expect("read --input")).expect("--input JSON");
    let h = |k: &str| hex::decode(j[k].as_str().expect(k).trim_start_matches("0x")).expect(k);
    let (pk, digest, sig) = (h("pk"), h("digest"), h("sig"));
    assert_eq!(pk.len(), latch_mldsa_zk::PK_LEN, "pk length");
    assert_eq!(sig.len(), latch_mldsa_zk::SIG_LEN, "sig length");
    Input { pk, digest: digest.try_into().expect("digest must be 32 bytes"), sig }
}

fn stdin_for(inp: &Input) -> SP1Stdin {
    let mut stdin = SP1Stdin::new();
    // Order and framing must match program/src/main.rs (three io::read_vec calls).
    stdin.write_vec(inp.pk.clone());
    stdin.write_vec(inp.digest.to_vec());
    stdin.write_vec(inp.sig.clone());
    stdin
}

fn main() {
    sp1_sdk::utils::setup_logger();
    let cli = Cli::parse();
    let client = ProverClient::from_env();

    match cli.cmd {
        Cmd::Execute => {
            let mut inputs: Vec<(String, Input)> =
                (0..16).filter_map(|i| fixture_case(i).map(|inp| (format!("case {i}"), inp))).collect();
            if let Some(path) = &cli.input {
                inputs.push((format!("input {}", path.display()), input_file(path)));
            }
            let mut bad = fixture_case(0).expect("case 0 is Latch-shaped");
            bad.sig[100] ^= 1;
            inputs.push(("case 0, tampered signature".into(), bad));

            for (name, inp) in inputs {
                let t = Instant::now();
                let (output, report) = client.execute(ELF, stdin_for(&inp)).run().expect("execution failed");
                let pv = PublicValues::abi_decode(output.as_slice()).expect("96-byte public values");
                assert_eq!(pv, PublicValues::compute(&inp.pk, &inp.digest, &inp.sig), "guest != native");
                println!(
                    "{name}: valid={} total_instructions={} mldsa44-verify cycles={:?} syscalls={} wall={:?}",
                    pv.valid,
                    report.total_instruction_count(),
                    report.cycle_tracker.get("mldsa44-verify"),
                    report.total_syscall_count(),
                    t.elapsed()
                );
            }
        }
        Cmd::Vkey => {
            let pk = client.setup(ELF).expect("setup");
            println!("{}", pk.verifying_key().bytes32());
        }
        Cmd::Prove { case, system, out } => {
            let (inp, source) = match &cli.input {
                Some(path) => (input_file(path), path.display().to_string()),
                None => (
                    fixture_case(case).expect("case must be ctx latch/v1 with a 32-byte message"),
                    format!("contracts/test/fixtures/mldsa44.json cases[{case}]"),
                ),
            };
            let t = Instant::now();
            let pk = client.setup(ELF).expect("setup");
            println!("setup: {:?}", t.elapsed());

            let t = Instant::now();
            let req = client.prove(&pk, stdin_for(&inp));
            let proof = match system {
                System::Core => req.core().run(),
                System::Compressed => req.compressed().run(),
                System::Groth16 => req.groth16().run(),
            }
            .expect("proving failed");
            let prove_secs = t.elapsed().as_secs_f64();
            println!("prove ({system:?}): {:?}", t.elapsed());

            client.verify(&proof, pk.verifying_key(), None).expect("proof does not verify");
            let pv = PublicValues::abi_decode(proof.public_values.as_slice()).expect("public values");
            assert!(pv.valid, "fixture signature must verify inside the guest");

            if let System::Groth16 = system {
                let bytes = proof.bytes();
                println!("groth16 proof bytes: {}", bytes.len());
                let fixture = json!({
                    "source": source,
                    "proveSeconds": prove_secs,
                    "prover": std::env::var("SP1_PROVER").unwrap_or_else(|_| "cpu".into()),
                    "sp1Sdk": "6.10.0",
                    "vkey": pk.verifying_key().bytes32(),
                    "pk": format!("0x{}", hex::encode(&inp.pk)),
                    "digest": format!("0x{}", hex::encode(inp.digest)),
                    "publicValues": format!("0x{}", hex::encode(proof.public_values.as_slice())),
                    "proof": format!("0x{}", hex::encode(&bytes)),
                });
                let out = out.unwrap_or_else(|| {
                    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                        .join("../contracts/test/fixtures/latch-mldsa44-groth16-fixture.json")
                });
                if let Some(dir) = out.parent() {
                    std::fs::create_dir_all(dir).unwrap();
                }
                std::fs::write(&out, serde_json::to_string_pretty(&fixture).unwrap()).unwrap();
                println!("wrote {}", out.display());
            }
        }
    }
}
