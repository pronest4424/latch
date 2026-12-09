// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {SLHDSASha2128sVerifier} from "../src/verifiers/SLHDSASha2128sVerifier.sol";

/// @notice SLH-DSA-SHA2-128s verifier against @noble/post-quantum fixtures (test/fixtures/slhdsa128s.json).
/// Malformed input is answered with `false` (never a revert).
contract SLHDSASha2128sVerifierTest is Test {
    SLHDSASha2128sVerifier v;
    string json;

    // signature layout: R (16) | FORS: 14 x (sk 16 + auth 12 x 16) | HT: 7 x (WOTS 35 x 16 + auth 9 x 16)
    uint256 constant FORS_OFF = 16;
    uint256 constant HT_OFF = 16 + 2912;

    function setUp() public {
        v = new SLHDSASha2128sVerifier();
        json = vm.readFile("test/fixtures/slhdsa128s.json");
    }

    function _case(uint256 i)
        internal
        view
        returns (bytes memory pk, bytes memory msg_, bytes memory ctx, bytes memory sig)
    {
        string memory p = string.concat(".cases[", vm.toString(i), "]");
        pk = vm.parseJsonBytes(json, string.concat(p, ".pk"));
        msg_ = vm.parseJsonBytes(json, string.concat(p, ".msg"));
        ctx = vm.parseJsonBytes(json, string.concat(p, ".ctx"));
        sig = vm.parseJsonBytes(json, string.concat(p, ".sig"));
    }

    function _flip(bytes memory b, uint256 i, uint8 mask) internal pure returns (bytes memory c) {
        c = bytes.concat(b);
        c[i] = bytes1(uint8(c[i]) ^ mask);
    }

    function test_acceptsAllFixtures() public view {
        uint256 n = vm.parseJsonUint(json, ".count");
        assertGe(n, 3);
        bool emptyCtx;
        for (uint256 i; i < n; i++) {
            (bytes memory pk, bytes memory m, bytes memory c, bytes memory s) = _case(i);
            if (c.length == 0) emptyCtx = true;
            assertTrue(v.verify(pk, m, c, s), string.concat("case ", vm.toString(i)));
        }
        assertTrue(emptyCtx);
    }

    function test_rejectsEachRegion() public view {
        (bytes memory pk, bytes memory m, bytes memory c, bytes memory s) = _case(0);
        uint256[9] memory idx = [
            uint256(0), // R
            FORS_OFF, // first FORS secret
            FORS_OFF + 16 + 5, // FORS auth path
            FORS_OFF + 13 * 208 + 200, // last FORS tree
            HT_OFF, // first WOTS chain of layer 0
            HT_OFF + 34 * 16 + 3, // checksum chain
            HT_OFF + 560 + 8, // XMSS auth path layer 0
            HT_OFF + 6 * 704 + 100, // top layer WOTS
            7855 // last byte
        ];
        for (uint256 i; i < idx.length; i++) {
            assertFalse(v.verify(pk, m, c, _flip(s, idx[i], 0x80)), vm.toString(idx[i]));
        }
    }

    function test_rejectsWrongMessageContextKey() public view {
        (bytes memory pk, bytes memory m, bytes memory c, bytes memory s) = _case(0);
        assertFalse(v.verify(pk, _flip(m, 31, 1), c, s));
        assertFalse(v.verify(pk, m, "latch/v2", s));
        assertFalse(v.verify(pk, m, "", s));
        assertFalse(v.verify(_flip(pk, 0, 1), m, c, s)); // PK.seed
        assertFalse(v.verify(_flip(pk, 31, 1), m, c, s)); // PK.root
        (bytes memory pk2,,,) = _case(1);
        assertFalse(v.verify(pk2, m, c, s));
    }

    function test_rejectsWrongLengths() public view {
        (bytes memory pk, bytes memory m, bytes memory c, bytes memory s) = _case(0);
        assertFalse(v.verify(pk, m, c, bytes.concat(s, hex"00")));
        bytes memory shortSig = new bytes(7855);
        for (uint256 i; i < 7855; i++) {
            shortSig[i] = s[i];
        }
        assertFalse(v.verify(pk, m, c, shortSig));
        assertFalse(v.verify(bytes.concat(pk, hex"00"), m, c, s));
        assertFalse(v.verify(new bytes(31), m, c, s));
        assertFalse(v.verify(pk, m, new bytes(256), s));
        assertFalse(v.verify(pk, m, c, ""));
    }

    /// forge-config: default.fuzz.runs = 32
    function testFuzz_rejectsBitFlips(uint256 pos, uint8 bit) public view {
        (bytes memory pk, bytes memory m, bytes memory c, bytes memory s) = _case(1);
        pos = bound(pos, 0, s.length - 1);
        assertFalse(v.verify(pk, m, c, _flip(s, pos, uint8(1) << (bit % 8))));
    }

    function test_gas_verify() public view {
        (bytes memory pk, bytes memory m, bytes memory c, bytes memory s) = _case(0);
        assertTrue(v.verify(pk, m, c, s));
    }
}
