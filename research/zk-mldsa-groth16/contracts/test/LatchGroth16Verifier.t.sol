// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console} from "forge-std/Test.sol";
import {ISP1Verifier} from "@sp1-contracts/ISP1Verifier.sol";
import {SP1Verifier as SP1VerifierV610} from "@sp1-contracts/v6.1.0/SP1VerifierGroth16.sol";
import {LatchGroth16Verifier, IMLDSA44Verify} from "../src/LatchGroth16Verifier.sol";
import {AcceptAllSP1Verifier, StrictSP1Verifier, GasBurnerSP1Verifier} from "./Mocks.sol";

contract LatchGroth16VerifierTest is Test {
    // Placeholder program vkey: the real one comes from `cargo run --bin vkey` in script/ (needs the SP1 toolchain).
    // Shifted right by 8 bits like real SP1 vkeys (they are BN254 field elements and start with 0x00).
    bytes32 constant VKEY = bytes32(uint256(keccak256("placeholder latch ml-dsa-44 program vkey")) >> 8);
    uint256 constant PROOF_LEN = 356; // size of an SP1 v6 Groth16 proof (selector + 3 words + 8 words)
    bytes constant CTX = "latch/v1";

    string json;
    AcceptAllSP1Verifier acceptAll;

    function setUp() public {
        json = vm.readFile("test/fixtures/public-values.json");
        acceptAll = new AcceptAllSP1Verifier();
    }

    function _case(uint256 i)
        internal
        view
        returns (bytes memory pk, bytes32 digest, bool valid, bytes memory publicValues)
    {
        string memory p = string.concat(".cases[", vm.toString(i), "]");
        pk = vm.parseJsonBytes(json, string.concat(p, ".pk"));
        digest = vm.parseJsonBytes32(json, string.concat(p, ".digest"));
        valid = vm.parseJsonBool(json, string.concat(p, ".valid"));
        publicValues = vm.parseJsonBytes(json, string.concat(p, ".publicValues"));
    }

    function _proof() internal pure returns (bytes memory p) {
        // Content does not matter for the mocks; EVM copy cost depends only on length.
        p = new bytes(PROOF_LEN);
        for (uint256 i; i < PROOF_LEN; i++) {
            p[i] = bytes1(uint8(uint256(keccak256(abi.encode(i)))) | 1);
        }
    }

    // ------------------------------------------------------------------ interface and encoding

    function test_selectorMatchesLatchIMLDSA44VerifierVerify() public pure {
        assertEq(IMLDSA44Verify.verify.selector, bytes4(keccak256("verify(bytes,bytes,bytes,bytes)")));
    }

    /// The Solidity encoding must equal what the Rust guest library commits, byte for byte
    /// (vectors written by `cargo run --release -p latch-mldsa-zk-bench --bin pv-vectors`).
    function test_expectedPublicValuesMatchRustGuestEncoding() public {
        LatchGroth16Verifier w = new LatchGroth16Verifier(acceptAll, VKEY);
        uint256 n = vm.parseJsonUint(json, ".count");
        assertGe(n, 4);
        uint256 matched;
        for (uint256 i; i < n; i++) {
            (bytes memory pk, bytes32 digest, bool valid, bytes memory pv) = _case(i);
            assertEq(pv.length, 96);
            assertEq(bytes32(pv), keccak256(pk), "pkHash word");
            bytes memory mine = w.expectedPublicValues(pk, digest);
            if (valid) {
                assertEq(mine, pv, string.concat("case ", vm.toString(i)));
                matched++;
            } else {
                // A proof of a failed verification can never satisfy the wrapper.
                assertTrue(keccak256(mine) != keccak256(pv), "invalid-signature public values must differ");
            }
        }
        assertGe(matched, 2);
    }

    // ------------------------------------------------------------------ behaviour with mocks

    function test_passesExactVKeyAndPublicValues() public {
        (bytes memory pk, bytes32 digest,, bytes memory pv) = _case(0);
        StrictSP1Verifier strict = new StrictSP1Verifier(VKEY, pv);
        LatchGroth16Verifier w = new LatchGroth16Verifier(strict, VKEY);
        assertTrue(w.verify(pk, abi.encodePacked(digest), CTX, _proof()));
        // A different digest or key yields different public values -> the verifier reverts -> false.
        assertFalse(w.verify(pk, abi.encodePacked(digest ^ bytes32(uint256(1))), CTX, _proof()));
        bytes memory pk2 = bytes.concat(pk);
        pk2[7] ^= 0x01;
        assertFalse(w.verify(pk2, abi.encodePacked(digest), CTX, _proof()));
        // Same inputs but the wrapper configured with another program vkey -> false.
        LatchGroth16Verifier w2 = new LatchGroth16Verifier(strict, bytes32(uint256(VKEY) ^ 1));
        assertFalse(w2.verify(pk, abi.encodePacked(digest), CTX, _proof()));
    }

    function test_rejectsMalformedInputWithoutCallingVerifier() public {
        (bytes memory pk, bytes32 digest,,) = _case(0);
        LatchGroth16Verifier w = new LatchGroth16Verifier(acceptAll, VKEY);
        bytes memory d = abi.encodePacked(digest);
        assertTrue(w.verify(pk, d, CTX, _proof()));
        assertFalse(w.verify(pk, d, "latch/v2", _proof()), "ctx");
        assertFalse(w.verify(pk, d, "", _proof()), "empty ctx");
        assertFalse(w.verify(pk, d, "latch/v1\x00", _proof()), "ctx with trailing byte");
        assertFalse(w.verify(pk, abi.encodePacked(digest, uint8(0)), CTX, _proof()), "33-byte message");
        assertFalse(w.verify(pk, "", CTX, _proof()), "empty message");
        bytes memory shortPk = new bytes(1311);
        assertFalse(w.verify(shortPk, d, CTX, _proof()), "short pk");
    }

    function test_verifierThatBurnsGasYieldsFalseNotRevert() public {
        (bytes memory pk, bytes32 digest,,) = _case(0);
        LatchGroth16Verifier w = new LatchGroth16Verifier(new GasBurnerSP1Verifier(), VKEY);
        assertFalse(w.verify(pk, abi.encodePacked(digest), CTX, _proof()));
    }

    function test_constructorChecks() public {
        vm.expectRevert(LatchGroth16Verifier.VerifierHasNoCode.selector);
        new LatchGroth16Verifier(ISP1Verifier(address(0xBEEF)), VKEY);
        vm.expectRevert(LatchGroth16Verifier.ZeroProgramVKey.selector);
        new LatchGroth16Verifier(acceptAll, bytes32(0));
    }

    // ------------------------------------------------------------------ with the real SP1 v6.1.0 Groth16 verifier

    /// The SP1 SDK 6.10.0 proves with circuit v6.1.0, so a Latch deployment would point at SP1VerifierGroth16 v6.1.0.
    /// No real v6.1.0 proof exists here; what we can check is that garbage or a wrong-version proof yields false.
    function test_realV610Verifier_badProofsReturnFalse() public {
        SP1VerifierV610 real = new SP1VerifierV610();
        assertEq(real.VERSION(), "v6.1.0");
        LatchGroth16Verifier w = new LatchGroth16Verifier(real, VKEY);
        (bytes memory pk, bytes32 digest,,) = _case(0);
        bytes memory d = abi.encodePacked(digest);
        assertFalse(w.verify(pk, d, CTX, _proof()), "random bytes");
        assertFalse(w.verify(pk, d, CTX, ""), "empty proof (slice out of bounds inside the verifier)");
        // Right selector, garbage body.
        bytes memory p = _proof();
        bytes4 sel = bytes4(real.VERIFIER_HASH());
        for (uint256 i; i < 4; i++) {
            p[i] = sel[i];
        }
        assertFalse(w.verify(pk, d, CTX, p), "right selector, garbage proof");
    }

    /// A proof that passes the selector / exit-code / vk-root checks but has off-curve points reaches the BN254
    /// precompiles, which then consume all gas they get. The wrapper caps the forwarded gas, so the cost of a bad
    /// proof is bounded and the answer is `false`.
    function test_realV610Verifier_offCurveProofIsBoundedAndFalse() public {
        SP1VerifierV610 real = new SP1VerifierV610();
        LatchGroth16Verifier w = new LatchGroth16Verifier(real, VKEY);
        (bytes memory pk, bytes32 digest,,) = _case(0);
        uint256[8] memory pts;
        for (uint256 i; i < 8; i++) {
            pts[i] = 1; // (1, 1) is not on alt_bn128
        }
        bytes memory p = abi.encodePacked(bytes4(real.VERIFIER_HASH()), abi.encode(uint256(0), real.VK_ROOT(), uint256(0), pts));
        assertEq(p.length, PROOF_LEN);
        uint256 g = gasleft();
        (bool ok, bytes memory ret) =
            address(w).call{gas: 10_000_000}(abi.encodeCall(w.verify, (pk, abi.encodePacked(digest), CTX, p)));
        uint256 used = g - gasleft();
        assertTrue(ok, "wrapper must not revert");
        assertFalse(abi.decode(ret, (bool)));
        console.log("wrapper + v6.1.0 verifier, off-curve proof, gas used of 10,000,000 given:", used);
        assertLt(used, w.VERIFY_GAS_LIMIT() + 100_000);
    }

    // ------------------------------------------------------------------ gas: wrapper overhead

    /// overhead = gas(wrapper.verify -> AcceptAll) - gas(AcceptAll.verifyProof called directly),
    /// both with cold accounts (vm.cool), same 96-byte public values and a 356-byte proof.
    function test_gas_wrapperOverhead() public {
        (bytes memory pk, bytes32 digest,, bytes memory pv) = _case(0);
        LatchGroth16Verifier w = new LatchGroth16Verifier(acceptAll, VKEY);
        bytes memory d = abi.encodePacked(digest);
        bytes memory proof = _proof();

        vm.cool(address(acceptAll));
        uint256 g = gasleft();
        acceptAll.verifyProof(VKEY, pv, proof);
        uint256 direct = g - gasleft();

        vm.cool(address(acceptAll));
        vm.cool(address(w));
        g = gasleft();
        bool ok = w.verify(pk, d, CTX, proof);
        uint256 wrapped = g - gasleft();
        assertTrue(ok);

        console.log("AcceptAll.verifyProof direct (cold), gas:", direct);
        console.log("LatchGroth16Verifier.verify -> AcceptAll (cold), gas:", wrapped);
        console.log("wrapper overhead, gas:", wrapped - direct);
    }
}
