// Builds ../program with the SP1 toolchain and exposes it as SP1_ELF_latch-mldsa44-program.
//
// Reproducible on purpose: the guest is compiled inside the pinned ghcr.io/succinctlabs/sp1:v6.10.0 image with the
// committed Cargo.lock (--locked), with research/zk-mldsa-groth16 mounted at the same path in every build, so the ELF
// and therefore the program vkey do not depend on the machine. The vkey the contracts are deployed with is committed
// in ../program/vkey.txt and checked by the workflow.
use sp1_build::{build_program_with_args, BuildArgs};

fn main() {
    build_program_with_args(
        "../program",
        BuildArgs {
            docker: true,
            tag: "v6.10.0".into(),
            locked: true,
            // The guest depends on ../lib and ../vendor, so the whole research folder is the Docker workspace.
            workspace_directory: Some("..".into()),
            ..Default::default()
        },
    )
}
