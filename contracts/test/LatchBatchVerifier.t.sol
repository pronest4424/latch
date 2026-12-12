// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {LatchTestBase} from "./utils/LatchTestBase.sol";
import {MockMLDSAVerifier, MockSLHVerifier} from "./utils/Mocks.sol";
import {IMLDSA44Verifier, ISLHDSAVerifier} from "../src/interfaces/IVerifiers.sol";
import {LatchBatchVerifier} from "../src/LatchBatchVerifier.sol";
import {MLDSA44Verifier} from "../src/verifiers/MLDSA44Verifier.sol";
import {SLHDSASha2128sVerifier} from "../src/verifiers/SLHDSASha2128sVerifier.sol";

/// @notice LatchBatchVerifier with mock verifiers (logic) and with the real verifiers on the noble
///         post-quantum fixtures (correctness + gas, run with -vv for the numbers).
contract LatchBatchVerifierTest is LatchTestBase {
    MockMLDSAVerifier mock;
    MockSLHVerifier slhMock;
    LatchBatchVerifier batch;
    bytes constant CTX = bytes("latch/v1");

    function setUp() public {
        mock = new MockMLDSAVerifier();
        slhMock = new MockSLHVerifier();
        batch = new LatchBatchVerifier(IMLDSA44Verifier(address(mock)), ISLHDSAVerifier(address(slhMock)));
    }

    function _mockSig(bytes memory pk, bytes memory m) internal pure returns (bytes memory) {
        return abi.encodePacked(keccak256(abi.encode(keccak256(pk), m, CTX)));
    }

    function _three() internal pure returns (LatchBatchVerifier.Entry[] memory e) {
        e = new LatchBatchVerifier.Entry[](3);
        for (uint256 i = 0; i < 3; ++i) {
            bytes memory pk = fakePk(i + 1);
            bytes memory m = abi.encodePacked("message-", bytes1(uint8(i)));
            e[i] = LatchBatchVerifier.Entry(m, pk, false, _mockSig(pk, m));
        }
    }

    function _hybridEntry(uint256 seed) internal pure returns (LatchBatchVerifier.HybridEntry memory h) {
        bytes memory m = abi.encodePacked("hybrid-", bytes1(uint8(seed)));
        bytes memory pk = fakePk(10 + seed);
        bytes memory slhPk = abi.encodePacked(keccak256(abi.encode("slh", seed)));
        h = LatchBatchVerifier.HybridEntry(
            m, pk, false, _mockSig(pk, m), slhPk, abi.encodePacked(keccak256(abi.encode(slhPk, m, CTX)))
        );
    }

    // ------------------------------------------------------------------ logic (mocks)

    function test_verifyBatch_allValid() public view {
        assertTrue(batch.verifyBatch(_three()));
    }

    function test_verifyBatch_anyBadEntryFails() public view {
        for (uint256 k; k < 3; k++) {
            LatchBatchVerifier.Entry[] memory e = _three();
            e[k].sig = abi.encodePacked(bytes32(uint256(0xdeadbeef)));
            assertFalse(batch.verifyBatch(e));
        }
    }

    function test_verifyBatch_empty_reverts() public {
        vm.expectRevert(LatchBatchVerifier.EmptyBatch.selector);
        batch.verifyBatch(new LatchBatchVerifier.Entry[](0));
    }

    function test_verifyBatch_mixedExpandedAndRaw() public view {
        LatchBatchVerifier.Entry[] memory e = _three();
        e[1].key = mock.expandKey(e[1].key);
        e[1].isExpanded = true;
        assertTrue(batch.verifyBatch(e));
        // the same expanded key flagged as raw must fail
        e[1].isExpanded = false;
        assertFalse(batch.verifyBatch(e));
    }

    function test_verifyHybrid() public view {
        LatchBatchVerifier.HybridEntry memory h = _hybridEntry(1);
        assertTrue(batch.verifyHybrid(h));
        LatchBatchVerifier.HybridEntry memory badM = _hybridEntry(1);
        badM.mldsaSig = abi.encodePacked(bytes32(uint256(1)));
        assertFalse(batch.verifyHybrid(badM));
        LatchBatchVerifier.HybridEntry memory badS = _hybridEntry(1);
        badS.slhdsaSig = abi.encodePacked(bytes32(uint256(1)));
        assertFalse(batch.verifyHybrid(badS));
    }

    function test_verifyHybridBatch() public {
        LatchBatchVerifier.HybridEntry[] memory e = new LatchBatchVerifier.HybridEntry[](2);
        e[0] = _hybridEntry(0);
        e[1] = _hybridEntry(1);
        assertTrue(batch.verifyHybridBatch(e));
        e[1].slhdsaSig = abi.encodePacked(bytes32(uint256(2)));
        assertFalse(batch.verifyHybridBatch(e));
        vm.expectRevert(LatchBatchVerifier.EmptyBatch.selector);
        batch.verifyHybridBatch(new LatchBatchVerifier.HybridEntry[](0));
    }

    function testFuzz_verifyBatch_oneCorrupt_alwaysFalse(uint8 which, bytes32 junk) public view {
        LatchBatchVerifier.Entry[] memory e = _three();
        uint256 i = which % 3;
        vm.assume(junk != bytes32(e[i].sig));
        e[i].sig = abi.encodePacked(junk);
        assertFalse(batch.verifyBatch(e));
    }

    // ------------------------------------------------------------------ real verifiers (fixtures)

    MLDSA44Verifier realM;
    SLHDSASha2128sVerifier realS;
    LatchBatchVerifier realBatch;

    function _real() internal {
        realM = new MLDSA44Verifier();
        realS = new SLHDSASha2128sVerifier();
        realBatch = new LatchBatchVerifier(IMLDSA44Verifier(address(realM)), ISLHDSAVerifier(address(realS)));
    }

    /// @dev Every ML-DSA-44 fixture signed with the Latch context, as raw-key entries.
    function _fixtureEntries() internal view returns (LatchBatchVerifier.Entry[] memory e) {
        string memory json = vm.readFile("test/fixtures/mldsa44.json");
        uint256 count = vm.parseJsonUint(json, ".count");
        LatchBatchVerifier.Entry[] memory all = new LatchBatchVerifier.Entry[](count);
        uint256 k;
        for (uint256 i; i < count; i++) {
            string memory p = string.concat(".cases[", vm.toString(i), "]");
            if (keccak256(vm.parseJsonBytes(json, string.concat(p, ".ctx"))) != keccak256(CTX)) continue;
            all[k++] = LatchBatchVerifier.Entry(
                vm.parseJsonBytes(json, string.concat(p, ".msg")),
                vm.parseJsonBytes(json, string.concat(p, ".pk")),
                false,
                vm.parseJsonBytes(json, string.concat(p, ".sig"))
            );
        }
        e = new LatchBatchVerifier.Entry[](k);
        for (uint256 i; i < k; i++) {
            e[i] = all[i];
        }
    }

    function test_real_batchAcceptsFixtures_andStopsEarly() public {
        _real();
        LatchBatchVerifier.Entry[] memory e = _fixtureEntries();
        assertGe(e.length, 4);

        uint256 g = gasleft();
        for (uint256 i; i < e.length; i++) {
            assertTrue(realM.verify(e[i].key, e[i].message, CTX, e[i].sig));
        }
        uint256 singles = g - gasleft();

        g = gasleft();
        assertTrue(realBatch.verifyBatch(e));
        uint256 batched = g - gasleft();

        // first entry tampered: the batch stops after one verification
        e[0].sig[100] = bytes1(uint8(e[0].sig[100]) ^ 1);
        g = gasleft();
        assertFalse(realBatch.verifyBatch(e));
        uint256 earlyExit = g - gasleft();

        emit log_named_uint("entries", e.length);
        emit log_named_uint("gas, separate verify calls", singles);
        emit log_named_uint("gas, verifyBatch (all valid)", batched);
        emit log_named_uint("gas, verifyBatch (entry 0 bad)", earlyExit);
        assertLt(earlyExit * 2, batched);
    }

    function test_real_expandedKeysAreCheaper() public {
        _real();
        LatchBatchVerifier.Entry[] memory e = _fixtureEntries();
        uint256 g = gasleft();
        assertTrue(realBatch.verifyBatch(e));
        uint256 raw = g - gasleft();
        for (uint256 i; i < e.length; i++) {
            e[i].key = realM.expandKey(e[i].key);
            e[i].isExpanded = true;
        }
        g = gasleft();
        assertTrue(realBatch.verifyBatch(e));
        uint256 expanded = g - gasleft();
        emit log_named_uint("gas, verifyBatch raw keys", raw);
        emit log_named_uint("gas, verifyBatch expanded keys", expanded);
        assertLt(expanded, raw);
    }

    function test_real_hybridFromScenario() public {
        _real();
        string memory sc = vm.readFile("test/fixtures/scenarios.json");
        LatchBatchVerifier.HybridEntry memory h = LatchBatchVerifier.HybridEntry(
            abi.encodePacked(vm.parseJsonBytes32(sc, ".hybrid.step0.digest")),
            vm.parseJsonBytes(sc, ".hybrid.mldsaPk"),
            false,
            vm.parseJsonBytes(sc, ".hybrid.step0.mldsaSig"),
            vm.parseJsonBytes(sc, ".hybrid.slhPk"),
            vm.parseJsonBytes(sc, ".hybrid.step0.slhSig")
        );
        assertTrue(realBatch.verifyHybrid(h));

        // a bad ML-DSA half skips SLH-DSA entirely
        uint256 g = gasleft();
        assertTrue(realBatch.verifyHybrid(h));
        uint256 full = g - gasleft();
        h.mldsaSig[50] = bytes1(uint8(h.mldsaSig[50]) ^ 1);
        g = gasleft();
        assertFalse(realBatch.verifyHybrid(h));
        uint256 skipped = g - gasleft();
        emit log_named_uint("gas, verifyHybrid valid", full);
        emit log_named_uint("gas, verifyHybrid bad ML-DSA (SLH skipped)", skipped);
        assertLt(skipped, full);
    }
}
