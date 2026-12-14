// Builds ../program with the SP1 toolchain (`cargo prove`) and exposes it as SP1_ELF_latch-mldsa44-program.
fn main() {
    sp1_build::build_program_with_args("../program", Default::default())
}
