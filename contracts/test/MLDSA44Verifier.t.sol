// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {MLDSA44Verifier} from "../src/verifiers/MLDSA44Verifier.sol";

/// @notice ML-DSA-44 verifier against @noble/post-quantum fixtures (test/fixtures/mldsa44.json).
/// Malformed input is answered with `false` (never a revert); early-reject paths are also checked by gas, since
/// a malformed hint or an out-of-range z must be rejected before the expensive part of the algorithm.
contract MLDSA44VerifierTest is Test {
    MLDSA44Verifier v;
    string json;

    uint256 constant Z_OFF = 32;
    uint256 constant H_OFF = 32 + 2304; // hint section: 80 indices + 4 counters

    function setUp() public {
        v = new MLDSA44Verifier();
        json = vm.readFile("test/fixtures/mldsa44.json");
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

    function _count() internal view returns (uint256) {
        return vm.parseJsonUint(json, ".count");
    }

    // ------------------------------------------------------------------ acceptance

    function test_acceptsAllFixtures() public view {
        uint256 n = _count();
        assertGe(n, 10);
        for (uint256 i; i < n; i++) {
            (bytes memory pk, bytes memory m, bytes memory c, bytes memory s) = _case(i);
            assertTrue(v.verify(pk, m, c, s), string.concat("verify case ", vm.toString(i)));
        }
    }

    function test_acceptsAllFixturesExpanded() public view {
        uint256 n = _count();
        for (uint256 i; i < n; i++) {
            (bytes memory pk, bytes memory m, bytes memory c, bytes memory s) = _case(i);
            bytes memory ek = v.expandKey(pk);
            assertEq(ek.length, v.EXPANDED_KEY_LENGTH());
            assertTrue(v.verifyExpanded(ek, m, c, s), string.concat("expanded case ", vm.toString(i)));
        }
    }

    function test_expandKeyStartsWithTr() public view {
        (bytes memory pk,,,) = _case(0);
        bytes memory ek = v.expandKey(pk);
        // tr = SHAKE256(pk, 64) is not available in Solidity; check determinism and size instead
        assertEq(keccak256(ek), keccak256(v.expandKey(pk)));
        assertEq(ek.length, 15424);
    }

    function test_expandKeyRevertsOnBadLength() public {
        vm.expectRevert(MLDSA44Verifier.InvalidPublicKeyLength.selector);
        v.expandKey(new bytes(1311));
    }

    // ------------------------------------------------------------------ tampering

    function _flip(bytes memory b, uint256 i, uint8 mask) internal pure returns (bytes memory c) {
        c = bytes.concat(b);
        c[i] = bytes1(uint8(c[i]) ^ mask);
    }

    function test_rejectsFlippedChallenge() public view {
        (bytes memory pk, bytes memory m, bytes memory c, bytes memory s) = _case(0);
        for (uint256 i; i < 32; i += 7) {
            assertFalse(v.verify(pk, m, c, _flip(s, i, 0x01)));
        }
    }

    function test_rejectsFlippedZ() public view {
        (bytes memory pk, bytes memory m, bytes memory c, bytes memory s) = _case(0);
        uint256[5] memory idx = [Z_OFF, Z_OFF + 100, Z_OFF + 700, Z_OFF + 1500, Z_OFF + 2303];
        for (uint256 i; i < idx.length; i++) {
            assertFalse(v.verify(pk, m, c, _flip(s, idx[i], 0x04)));
        }
    }

    function test_rejectsChangedHint() public view {
        (bytes memory pk, bytes memory m, bytes memory c, bytes memory s) = _case(_count() - 1); // many hints
        uint8 used = uint8(s[H_OFF + 83]);
        assertGt(used, 2);
        // move one hint position by one, keeping the encoding canonical when possible
        bytes memory t = bytes.concat(s);
        uint8 first = uint8(t[H_OFF]);
        uint8 second = uint8(t[H_OFF + 1]);
        if (uint8(t[H_OFF + 80]) >= 2 && first + 1 < second) t[H_OFF] = bytes1(first + 1);
        else t[H_OFF] = bytes1(first == 0 ? 0 : first - 1);
        assertFalse(v.verify(pk, m, c, t));
        // drop the last hint: decrement the last counter and clear its index byte
        t = bytes.concat(s);
        t[H_OFF + 83] = bytes1(used - 1);
        if (uint8(t[H_OFF + 82]) > used - 1) t[H_OFF + 82] = bytes1(used - 1);
        if (uint8(t[H_OFF + 81]) > used - 1) t[H_OFF + 81] = bytes1(used - 1);
        if (uint8(t[H_OFF + 80]) > used - 1) t[H_OFF + 80] = bytes1(used - 1);
        t[H_OFF + used - 1] = 0;
        assertFalse(v.verify(pk, m, c, t));
    }

    function test_rejectsWrongMessage() public view {
        (bytes memory pk, bytes memory m, bytes memory c, bytes memory s) = _case(0);
        assertFalse(v.verify(pk, _flip(m, 0, 1), c, s));
        assertFalse(v.verify(pk, bytes.concat(m, hex"00"), c, s));
    }

    function test_rejectsWrongContext() public view {
        (bytes memory pk, bytes memory m, bytes memory c, bytes memory s) = _case(0);
        assertEq(string(c), "latch/v1");
        assertFalse(v.verify(pk, m, "latch/v2", s));
        assertFalse(v.verify(pk, m, "", s));
        assertFalse(v.verify(pk, m, bytes.concat(c, hex"00"), s));
    }

    function test_rejectsWrongPublicKey() public view {
        (bytes memory pk, bytes memory m, bytes memory c, bytes memory s) = _case(0);
        (bytes memory pk2,,,) = _case(6); // another key
        assertTrue(keccak256(pk) != keccak256(pk2));
        assertFalse(v.verify(pk2, m, c, s));
        assertFalse(v.verify(_flip(pk, 0, 1), m, c, s)); // rho
        assertFalse(v.verify(_flip(pk, 500, 1), m, c, s)); // t1
        assertFalse(v.verifyExpanded(v.expandKey(pk2), m, c, s));
    }

    function test_rejectsWrongLengths() public view {
        (bytes memory pk, bytes memory m, bytes memory c, bytes memory s) = _case(0);
        assertFalse(v.verify(pk, m, c, bytes.concat(s, hex"00")));
        bytes memory shortSig = new bytes(2419);
        for (uint256 i; i < 2419; i++) {
            shortSig[i] = s[i];
        }
        assertFalse(v.verify(pk, m, c, shortSig));
        assertFalse(v.verify(bytes.concat(pk, hex"00"), m, c, s));
        assertFalse(v.verify(new bytes(0), m, c, s));
        assertFalse(v.verify(pk, m, new bytes(256), s)); // context longer than 255 bytes
        assertFalse(v.verifyExpanded(new bytes(15423), m, c, s));
        assertFalse(v.verify(pk, m, c, ""));
    }

    function test_acceptsContextOf255Bytes() public view {
        // fixture set includes a 255-byte context
        uint256 n = _count();
        bool found;
        for (uint256 i; i < n; i++) {
            (bytes memory pk, bytes memory m, bytes memory c, bytes memory s) = _case(i);
            if (c.length == 255) {
                found = true;
                assertTrue(v.verify(pk, m, c, s));
            }
        }
        assertTrue(found);
    }

    /// @dev z coefficient 0 with u = 78 gives |z| = gamma1 - 78 = gamma1 - beta: out of range, rejected early.
    function test_rejectsZNormOutOfRange() public view {
        (bytes memory pk, bytes memory m, bytes memory c, bytes memory s) = _case(0);
        bytes memory ek = v.expandKey(pk);
        // first z coefficient = bits 0..17 of bytes 32..34 (little-endian)
        uint256[4] memory us = [uint256(0), 78, 262066, 262143];
        for (uint256 k; k < us.length; k++) {
            bytes memory t = _setZ0(s, us[k]);
            uint256 g = gasleft();
            assertFalse(v.verifyExpanded(ek, m, c, t));
            assertLt(g - gasleft(), 400_000, "norm check must reject before the main computation");
        }
        // u = 79 is in range: rejected only later (by the challenge comparison)
        bytes memory ok = _setZ0(s, 79);
        uint256 g2 = gasleft();
        assertFalse(v.verifyExpanded(ek, m, c, ok));
        assertGt(g2 - gasleft(), 1_000_000);
    }

    function _setZ0(bytes memory s, uint256 u) internal pure returns (bytes memory t) {
        t = bytes.concat(s);
        t[Z_OFF] = bytes1(uint8(u));
        t[Z_OFF + 1] = bytes1(uint8(u >> 8));
        t[Z_OFF + 2] = bytes1((uint8(t[Z_OFF + 2]) & 0xfc) | uint8((u >> 16) & 3));
    }

    function test_rejectsMalformedHints() public view {
        (bytes memory pk, bytes memory m, bytes memory c, bytes memory s) = _case(_count() - 1);
        bytes memory ek = v.expandKey(pk);
        uint8 used = uint8(s[H_OFF + 83]);
        // (a) more than omega = 80 hints
        bytes memory t = bytes.concat(s);
        t[H_OFF + 83] = bytes1(uint8(81));
        _assertEarlyReject(ek, m, c, t);
        // (b) counters decreasing
        t = bytes.concat(s);
        t[H_OFF + 81] = bytes1(uint8(t[H_OFF + 80]) == 0 ? 0 : uint8(t[H_OFF + 80]) - 1);
        if (uint8(t[H_OFF + 80]) > 0) _assertEarlyReject(ek, m, c, t);
        // (c) indices not strictly increasing inside one polynomial
        t = bytes.concat(s);
        uint256 p = _polyWithTwoHints(s);
        uint256 startIdx = p == 0 ? 0 : uint8(s[H_OFF + 80 + p - 1]);
        t[H_OFF + startIdx + 1] = t[H_OFF + startIdx]; // equal neighbours
        _assertEarlyReject(ek, m, c, t);
        t = bytes.concat(s);
        (t[H_OFF + startIdx], t[H_OFF + startIdx + 1]) = (t[H_OFF + startIdx + 1], t[H_OFF + startIdx]); // swapped
        _assertEarlyReject(ek, m, c, t);
        // (d) non-zero padding after the last used index
        if (used < 80) {
            t = bytes.concat(s);
            t[H_OFF + 79] = bytes1(uint8(1));
            _assertEarlyReject(ek, m, c, t);
        }
    }

    function _polyWithTwoHints(bytes memory s) internal pure returns (uint256) {
        uint256 prev;
        for (uint256 i; i < 4; i++) {
            uint256 cnt = uint8(s[H_OFF + 80 + i]);
            if (cnt >= prev + 2) return i;
            prev = cnt;
        }
        revert("fixture has no polynomial with two hints");
    }

    function _assertEarlyReject(bytes memory ek, bytes memory m, bytes memory c, bytes memory t) internal view {
        uint256 g = gasleft();
        assertFalse(v.verifyExpanded(ek, m, c, t));
        assertLt(g - gasleft(), 200_000, "malformed hints must be rejected while decoding");
    }

    /// forge-config: default.fuzz.runs = 24
    function testFuzz_rejectsBitFlips(uint256 pos, uint8 bit) public view {
        (bytes memory pk, bytes memory m, bytes memory c, bytes memory s) = _case(1);
        bytes memory ek = v.expandKey(pk);
        pos = bound(pos, 0, s.length - 1);
        bytes memory t = _flip(s, pos, uint8(1) << (bit % 8));
        assertFalse(v.verifyExpanded(ek, m, c, t));
    }

    /// forge-config: default.fuzz.runs = 16
    function testFuzz_rejectsMessageBitFlips(uint256 pos, uint8 bit) public view {
        (bytes memory pk, bytes memory m, bytes memory c, bytes memory s) = _case(0);
        pos = bound(pos, 0, m.length - 1);
        assertFalse(v.verify(pk, _flip(m, pos, uint8(1) << (bit % 8)), c, s));
    }

    // ------------------------------------------------------------------ gas (for the README table)

    function test_gas_verify() public view {
        (bytes memory pk, bytes memory m, bytes memory c, bytes memory s) = _case(0);
        assertTrue(v.verify(pk, m, c, s));
    }

    function test_gas_verifyExpanded() public {
        (bytes memory pk, bytes memory m, bytes memory c, bytes memory s) = _case(0);
        bytes memory ek = v.expandKey(pk);
        uint256 g = gasleft();
        assertTrue(v.verifyExpanded(ek, m, c, s));
        emit log_named_uint("verifyExpanded gas", g - gasleft());
    }
}
