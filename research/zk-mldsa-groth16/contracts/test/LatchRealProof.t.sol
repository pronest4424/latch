// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console} from "forge-std/Test.sol";
import {SP1Verifier as SP1VerifierV610} from "@sp1-contracts/v6.1.0/SP1VerifierGroth16.sol";
import {LatchGroth16Verifier} from "../src/LatchGroth16Verifier.sol";

/// End-to-end check with a REAL ML-DSA-44 Groth16 proof. The fixture is produced on Linux by
///   cd script && cargo run --release -- prove --system groth16
/// (sp1-sdk 6.10.0 -> circuit v6.1.0 -> SP1VerifierGroth16 v6.1.0). The fixture was produced by GitHub Actions run
/// 49345956436 (.github/workflows/zk-mldsa-proof.yml); without the file this test is skipped.
contract LatchRealProofTest is Test {
    string constant PATH = "test/fixtures/latch-mldsa44-groth16-fixture.json";

    function test_gas_realLatchMldsaProof_ifPresent() public {
        if (!vm.exists(PATH)) {
            console.log("SKIPPED: no", PATH, "(generate it on Linux, see README)");
            vm.skip(true);
        }
        string memory j = vm.readFile(PATH);
        bytes32 vkey = vm.parseJsonBytes32(j, ".vkey");
        bytes memory pk = vm.parseJsonBytes(j, ".pk");
        bytes32 digest = vm.parseJsonBytes32(j, ".digest");
        bytes memory pv = vm.parseJsonBytes(j, ".publicValues");
        bytes memory proof = vm.parseJsonBytes(j, ".proof");

        SP1VerifierV610 sp1 = new SP1VerifierV610();
        LatchGroth16Verifier w = new LatchGroth16Verifier(sp1, vkey);
        assertEq(w.expectedPublicValues(pk, digest), pv, "guest public values != wrapper encoding");

        vm.cool(address(sp1));
        uint256 g = gasleft();
        sp1.verifyProof(vkey, pv, proof);
        console.log("SP1VerifierGroth16 v6.1.0, Latch ML-DSA-44 proof, gas:", g - gasleft());

        vm.cool(address(sp1));
        vm.cool(address(w));
        g = gasleft();
        bool ok = w.verify(pk, abi.encodePacked(digest), "latch/v1", proof);
        console.log("LatchGroth16Verifier.verify end to end, gas:", g - gasleft());
        console.log("proof bytes:", proof.length);
        assertTrue(ok);

        bytes memory d2 = abi.encodePacked(digest ^ bytes32(uint256(1)));
        assertFalse(w.verify(pk, d2, "latch/v1", proof), "proof must not transfer to another digest");
    }
}
