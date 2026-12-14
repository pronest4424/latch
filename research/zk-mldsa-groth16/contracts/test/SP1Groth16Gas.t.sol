// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {console} from "forge-std/Test.sol";
// Succinct's own v6 Groth16 test: we inherit it so PROGRAM_VKEY / PUBLIC_VALUES / PROOF_BYTES are byte-for-byte the
// fixture shipped in succinctlabs/sp1-contracts (tag v6.1.1, commit d3629729c3216eb51bd4859d027a8eb729399fa4),
// file contracts/test/SP1VerifierGroth16V6.sol. That proof is for Succinct's Fibonacci example program (n = 20),
// NOT for ML-DSA. Its own test (test_VerifyProof_V6) runs here as well.
import {SP1VerifierGroth16V6Test} from "../lib/sp1-contracts/contracts/test/SP1VerifierGroth16V6.sol";
import {SP1Verifier as SP1VerifierV600} from "@sp1-contracts/v6.0.0/SP1VerifierGroth16.sol";

contract SP1Groth16GasTest is SP1VerifierGroth16V6Test {
    /// Execution gas of one SP1VerifierGroth16 (v6.0.0) verifyProof call on a real Groth16 proof.
    /// Measured with gasleft() around the external call (includes the CALL from this test contract,
    /// i.e. cold account access + calldata copy; excludes the 21,000 tx base cost and tx calldata gas).
    function test_gas_sp1Groth16V600_realFixtureProof() public {
        assertEq(PROOF_BYTES.length, 356, "proof bytes: 4 selector + exitCode + vkRoot + nonce + 8 words");
        assertEq(PUBLIC_VALUES.length, 96);
        vm.cool(verifier); // as in a real transaction: first touch of the verifier is a cold access
        uint256 g = gasleft();
        SP1VerifierV600(verifier).verifyProof(PROGRAM_VKEY, PUBLIC_VALUES, PROOF_BYTES);
        uint256 used = g - gasleft();
        console.log("SP1VerifierGroth16 v6.0.0 verifyProof, real fixture proof, gasleft delta:", used);
        console.log("proof bytes:", PROOF_BYTES.length);
        console.log("public values bytes:", PUBLIC_VALUES.length);
    }

    function test_realFixtureProof_tamperedPublicValuesRevert() public {
        bytes memory pv = PUBLIC_VALUES;
        pv[95] ^= 0x01;
        vm.expectRevert();
        SP1VerifierV600(verifier).verifyProof(PROGRAM_VKEY, pv, PROOF_BYTES);
    }

    /// Finding: a malformed curve point makes the pairing precompile fail, which consumes all gas forwarded to it.
    /// The test call below is given 10,000,000 gas and the revert burns (almost) all of it.
    function test_realFixtureProof_tamperedProofReverts() public {
        bytes memory p = PROOF_BYTES;
        p[200] ^= 0x01; // inside the Groth16 points
        uint256 g = gasleft();
        (bool ok,) = verifier.call{gas: 10_000_000}(
            abi.encodeCall(SP1VerifierV600.verifyProof, (PROGRAM_VKEY, PUBLIC_VALUES, p))
        );
        uint256 used = g - gasleft();
        assertFalse(ok);
        console.log("tampered proof (off-curve point), gas burned of 10,000,000 forwarded:", used);
        assertGt(used, 9_000_000);
    }

    function test_realFixtureProof_otherVKeyReverts() public {
        vm.expectRevert();
        SP1VerifierV600(verifier).verifyProof(bytes32(uint256(PROGRAM_VKEY) ^ 1), PUBLIC_VALUES, PROOF_BYTES);
    }
}
