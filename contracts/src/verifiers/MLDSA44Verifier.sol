// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title MLDSA44Verifier
/// @notice Stateless FIPS 204 ML-DSA-44 signature verification (pure mode, with context string).
/// @dev Written from the FIPS 204 text (August 2024). Everything that matters runs in one inline-assembly block
///      that uses a fixed memory map and ends with `return`, so no Solidity code runs after it.
///      Keccak-f[1600] / SHAKE128 / SHAKE256 are implemented here in Yul (the KECCAK256 opcode only offers
///      Keccak-256 padding).
///
///      Two ways to verify:
///      - `verify(pk, message, ctx, sig)`: the full algorithm from the 1312-byte public key.
///      - `verifyExpanded(ek, message, ctx, sig)`: same result, but reads A-hat, NTT(t1 * 2^d) and tr from an
///        "expanded key" made once by `expandKey(pk)`. This skips ExpandA (about 80 Keccak permutations),
///        the hash of the public key and four NTTs. The caller must only pass an `ek` it computed itself
///        from a trusted `pk` (the Latch accounts do this on-chain when the key is set).
///
///      Malformed input (wrong lengths, context longer than 255 bytes, malformed hint encoding, z out of range)
///      makes `verify` / `verifyExpanded` return false; they never revert on input. `expandKey` reverts on a
///      public key of the wrong length.
///
///      Memory map (bytes):
///      0x0100 round constants (24 words)    0x0400 Keccak state A     0x0800 Keccak state B
///      0x0c00 zetas, 256 x uint32 packed   0x1000 hint masks (4)     0x1080 rho as 4 lanes
///      0x1100 lanes for the final hash     0x2000.. z-hat polys (4 x 0x2000)
///      0xa000 accumulator                  0xc000 c-hat              0xe000 t1 / t1-hat
///      0x10000 A-hat poly                  0x12400 byte buffer / expandKey output
///      0x16400 public key buffer (expandKey)
contract MLDSA44Verifier {
    /// @notice Byte length of an ML-DSA-44 public key.
    uint256 public constant PUBLIC_KEY_LENGTH = 1312;
    /// @notice Byte length of an ML-DSA-44 signature.
    uint256 public constant SIGNATURE_LENGTH = 2420;
    /// @notice Byte length of an expanded key: tr (64) || A-hat (16 x 768) || NTT(t1*2^d) (4 x 768).
    uint256 public constant EXPANDED_KEY_LENGTH = 15424;

    error InvalidPublicKeyLength();

    uint256 private constant MODE_DIRECT = 0;
    uint256 private constant MODE_EXPANDED = 1;
    uint256 private constant MODE_EXPAND_KEY = 2;

    /// @notice Verify an ML-DSA-44 signature over `message` with context `ctx` (FIPS 204 Algorithm 3).
    function verify(bytes calldata pk, bytes calldata message, bytes calldata ctx, bytes calldata sig)
        external
        view
        returns (bool)
    {
        uint256 kO;
        uint256 mO;
        uint256 cO;
        uint256 sO;
        assembly {
            kO := pk.offset
            mO := message.offset
            cO := ctx.offset
            sO := sig.offset
        }
        _run(MODE_DIRECT, kO, pk.length, mO, message.length, cO, ctx.length, sO, sig.length);
    }

    /// @notice Same as `verify` but from an expanded key made by `expandKey`.
    function verifyExpanded(bytes calldata ek, bytes calldata message, bytes calldata ctx, bytes calldata sig)
        external
        view
        returns (bool)
    {
        uint256 kO;
        uint256 mO;
        uint256 cO;
        uint256 sO;
        assembly {
            kO := ek.offset
            mO := message.offset
            cO := ctx.offset
            sO := sig.offset
        }
        _run(MODE_EXPANDED, kO, ek.length, mO, message.length, cO, ctx.length, sO, sig.length);
    }

    /// @notice Expand a public key: tr = H(pk, 64) || A-hat (row-major, 3-byte big-endian coefficients)
    ///         || NTT(t1 * 2^13) (3-byte big-endian coefficients, reduced mod q).
    function expandKey(bytes calldata pk) external view returns (bytes memory) {
        uint256 kO;
        assembly {
            kO := pk.offset
        }
        _run(MODE_EXPAND_KEY, kO, pk.length, 0, 0, 0, 0, 0, 0);
    }

    function _run(
        uint256 mode,
        uint256 kOff,
        uint256 kLen,
        uint256 mOff,
        uint256 mLen,
        uint256 cOff,
        uint256 cLen,
        uint256 sOff,
        uint256 sLen
    ) private pure {
        assembly {
            // ---------------------------------------------------------------- Keccak-f[1600]
            // State lanes live at 0x400 + 32*(x+5y) (and the ping-pong copy at 0x800). Lanes may carry
            // garbage above bit 63 between permutations; every reader masks with 2^64-1.
            function kround12(rc) {
                let d0, d1, d2, d3, d4
                {
                    let c0 :=
                        and(
                            xor(xor(xor(xor(mload(0x400), mload(0x4a0)), mload(0x540)), mload(0x5e0)), mload(0x680)),
                            0xffffffffffffffff
                        )
                    let c1 :=
                        and(
                            xor(xor(xor(xor(mload(0x420), mload(0x4c0)), mload(0x560)), mload(0x600)), mload(0x6a0)),
                            0xffffffffffffffff
                        )
                    let c2 :=
                        and(
                            xor(xor(xor(xor(mload(0x440), mload(0x4e0)), mload(0x580)), mload(0x620)), mload(0x6c0)),
                            0xffffffffffffffff
                        )
                    let c3 :=
                        and(
                            xor(xor(xor(xor(mload(0x460), mload(0x500)), mload(0x5a0)), mload(0x640)), mload(0x6e0)),
                            0xffffffffffffffff
                        )
                    let c4 :=
                        and(
                            xor(xor(xor(xor(mload(0x480), mload(0x520)), mload(0x5c0)), mload(0x660)), mload(0x700)),
                            0xffffffffffffffff
                        )
                    d0 := xor(c4, or(shl(1, c1), shr(63, c1)))
                    d1 := xor(c0, or(shl(1, c2), shr(63, c2)))
                    d2 := xor(c1, or(shl(1, c3), shr(63, c3)))
                    d3 := xor(c2, or(shl(1, c4), shr(63, c4)))
                    d4 := xor(c3, or(shl(1, c0), shr(63, c0)))
                }
                {
                    let b0 := xor(mload(0x400), d0)
                    let b1 := and(xor(mload(0x4c0), d1), 0xffffffffffffffff)
                    b1 := or(shl(44, b1), shr(20, b1))
                    let b2 := and(xor(mload(0x580), d2), 0xffffffffffffffff)
                    b2 := or(shl(43, b2), shr(21, b2))
                    let b3 := and(xor(mload(0x640), d3), 0xffffffffffffffff)
                    b3 := or(shl(21, b3), shr(43, b3))
                    let b4 := and(xor(mload(0x700), d4), 0xffffffffffffffff)
                    b4 := or(shl(14, b4), shr(50, b4))
                    mstore(0x800, xor(xor(b0, and(not(b1), b2)), rc))
                    mstore(0x820, xor(b1, and(not(b2), b3)))
                    mstore(0x840, xor(b2, and(not(b3), b4)))
                    mstore(0x860, xor(b3, and(not(b4), b0)))
                    mstore(0x880, xor(b4, and(not(b0), b1)))
                }
                {
                    let b0 := and(xor(mload(0x460), d3), 0xffffffffffffffff)
                    b0 := or(shl(28, b0), shr(36, b0))
                    let b1 := and(xor(mload(0x520), d4), 0xffffffffffffffff)
                    b1 := or(shl(20, b1), shr(44, b1))
                    let b2 := and(xor(mload(0x540), d0), 0xffffffffffffffff)
                    b2 := or(shl(3, b2), shr(61, b2))
                    let b3 := and(xor(mload(0x600), d1), 0xffffffffffffffff)
                    b3 := or(shl(45, b3), shr(19, b3))
                    let b4 := and(xor(mload(0x6c0), d2), 0xffffffffffffffff)
                    b4 := or(shl(61, b4), shr(3, b4))
                    mstore(0x8a0, xor(b0, and(not(b1), b2)))
                    mstore(0x8c0, xor(b1, and(not(b2), b3)))
                    mstore(0x8e0, xor(b2, and(not(b3), b4)))
                    mstore(0x900, xor(b3, and(not(b4), b0)))
                    mstore(0x920, xor(b4, and(not(b0), b1)))
                }
                {
                    let b0 := and(xor(mload(0x420), d1), 0xffffffffffffffff)
                    b0 := or(shl(1, b0), shr(63, b0))
                    let b1 := and(xor(mload(0x4e0), d2), 0xffffffffffffffff)
                    b1 := or(shl(6, b1), shr(58, b1))
                    let b2 := and(xor(mload(0x5a0), d3), 0xffffffffffffffff)
                    b2 := or(shl(25, b2), shr(39, b2))
                    let b3 := and(xor(mload(0x660), d4), 0xffffffffffffffff)
                    b3 := or(shl(8, b3), shr(56, b3))
                    let b4 := and(xor(mload(0x680), d0), 0xffffffffffffffff)
                    b4 := or(shl(18, b4), shr(46, b4))
                    mstore(0x940, xor(b0, and(not(b1), b2)))
                    mstore(0x960, xor(b1, and(not(b2), b3)))
                    mstore(0x980, xor(b2, and(not(b3), b4)))
                    mstore(0x9a0, xor(b3, and(not(b4), b0)))
                    mstore(0x9c0, xor(b4, and(not(b0), b1)))
                }
                {
                    let b0 := and(xor(mload(0x480), d4), 0xffffffffffffffff)
                    b0 := or(shl(27, b0), shr(37, b0))
                    let b1 := and(xor(mload(0x4a0), d0), 0xffffffffffffffff)
                    b1 := or(shl(36, b1), shr(28, b1))
                    let b2 := and(xor(mload(0x560), d1), 0xffffffffffffffff)
                    b2 := or(shl(10, b2), shr(54, b2))
                    let b3 := and(xor(mload(0x620), d2), 0xffffffffffffffff)
                    b3 := or(shl(15, b3), shr(49, b3))
                    let b4 := and(xor(mload(0x6e0), d3), 0xffffffffffffffff)
                    b4 := or(shl(56, b4), shr(8, b4))
                    mstore(0x9e0, xor(b0, and(not(b1), b2)))
                    mstore(0xa00, xor(b1, and(not(b2), b3)))
                    mstore(0xa20, xor(b2, and(not(b3), b4)))
                    mstore(0xa40, xor(b3, and(not(b4), b0)))
                    mstore(0xa60, xor(b4, and(not(b0), b1)))
                }
                {
                    let b0 := and(xor(mload(0x440), d2), 0xffffffffffffffff)
                    b0 := or(shl(62, b0), shr(2, b0))
                    let b1 := and(xor(mload(0x500), d3), 0xffffffffffffffff)
                    b1 := or(shl(55, b1), shr(9, b1))
                    let b2 := and(xor(mload(0x5c0), d4), 0xffffffffffffffff)
                    b2 := or(shl(39, b2), shr(25, b2))
                    let b3 := and(xor(mload(0x5e0), d0), 0xffffffffffffffff)
                    b3 := or(shl(41, b3), shr(23, b3))
                    let b4 := and(xor(mload(0x6a0), d1), 0xffffffffffffffff)
                    b4 := or(shl(2, b4), shr(62, b4))
                    mstore(0xa80, xor(b0, and(not(b1), b2)))
                    mstore(0xaa0, xor(b1, and(not(b2), b3)))
                    mstore(0xac0, xor(b2, and(not(b3), b4)))
                    mstore(0xae0, xor(b3, and(not(b4), b0)))
                    mstore(0xb00, xor(b4, and(not(b0), b1)))
                }
            }
            function kround21(rc) {
                let d0, d1, d2, d3, d4
                {
                    let c0 :=
                        and(
                            xor(xor(xor(xor(mload(0x800), mload(0x8a0)), mload(0x940)), mload(0x9e0)), mload(0xa80)),
                            0xffffffffffffffff
                        )
                    let c1 :=
                        and(
                            xor(xor(xor(xor(mload(0x820), mload(0x8c0)), mload(0x960)), mload(0xa00)), mload(0xaa0)),
                            0xffffffffffffffff
                        )
                    let c2 :=
                        and(
                            xor(xor(xor(xor(mload(0x840), mload(0x8e0)), mload(0x980)), mload(0xa20)), mload(0xac0)),
                            0xffffffffffffffff
                        )
                    let c3 :=
                        and(
                            xor(xor(xor(xor(mload(0x860), mload(0x900)), mload(0x9a0)), mload(0xa40)), mload(0xae0)),
                            0xffffffffffffffff
                        )
                    let c4 :=
                        and(
                            xor(xor(xor(xor(mload(0x880), mload(0x920)), mload(0x9c0)), mload(0xa60)), mload(0xb00)),
                            0xffffffffffffffff
                        )
                    d0 := xor(c4, or(shl(1, c1), shr(63, c1)))
                    d1 := xor(c0, or(shl(1, c2), shr(63, c2)))
                    d2 := xor(c1, or(shl(1, c3), shr(63, c3)))
                    d3 := xor(c2, or(shl(1, c4), shr(63, c4)))
                    d4 := xor(c3, or(shl(1, c0), shr(63, c0)))
                }
                {
                    let b0 := xor(mload(0x800), d0)
                    let b1 := and(xor(mload(0x8c0), d1), 0xffffffffffffffff)
                    b1 := or(shl(44, b1), shr(20, b1))
                    let b2 := and(xor(mload(0x980), d2), 0xffffffffffffffff)
                    b2 := or(shl(43, b2), shr(21, b2))
                    let b3 := and(xor(mload(0xa40), d3), 0xffffffffffffffff)
                    b3 := or(shl(21, b3), shr(43, b3))
                    let b4 := and(xor(mload(0xb00), d4), 0xffffffffffffffff)
                    b4 := or(shl(14, b4), shr(50, b4))
                    mstore(0x400, xor(xor(b0, and(not(b1), b2)), rc))
                    mstore(0x420, xor(b1, and(not(b2), b3)))
                    mstore(0x440, xor(b2, and(not(b3), b4)))
                    mstore(0x460, xor(b3, and(not(b4), b0)))
                    mstore(0x480, xor(b4, and(not(b0), b1)))
                }
                {
                    let b0 := and(xor(mload(0x860), d3), 0xffffffffffffffff)
                    b0 := or(shl(28, b0), shr(36, b0))
                    let b1 := and(xor(mload(0x920), d4), 0xffffffffffffffff)
                    b1 := or(shl(20, b1), shr(44, b1))
                    let b2 := and(xor(mload(0x940), d0), 0xffffffffffffffff)
                    b2 := or(shl(3, b2), shr(61, b2))
                    let b3 := and(xor(mload(0xa00), d1), 0xffffffffffffffff)
                    b3 := or(shl(45, b3), shr(19, b3))
                    let b4 := and(xor(mload(0xac0), d2), 0xffffffffffffffff)
                    b4 := or(shl(61, b4), shr(3, b4))
                    mstore(0x4a0, xor(b0, and(not(b1), b2)))
                    mstore(0x4c0, xor(b1, and(not(b2), b3)))
                    mstore(0x4e0, xor(b2, and(not(b3), b4)))
                    mstore(0x500, xor(b3, and(not(b4), b0)))
                    mstore(0x520, xor(b4, and(not(b0), b1)))
                }
                {
                    let b0 := and(xor(mload(0x820), d1), 0xffffffffffffffff)
                    b0 := or(shl(1, b0), shr(63, b0))
                    let b1 := and(xor(mload(0x8e0), d2), 0xffffffffffffffff)
                    b1 := or(shl(6, b1), shr(58, b1))
                    let b2 := and(xor(mload(0x9a0), d3), 0xffffffffffffffff)
                    b2 := or(shl(25, b2), shr(39, b2))
                    let b3 := and(xor(mload(0xa60), d4), 0xffffffffffffffff)
                    b3 := or(shl(8, b3), shr(56, b3))
                    let b4 := and(xor(mload(0xa80), d0), 0xffffffffffffffff)
                    b4 := or(shl(18, b4), shr(46, b4))
                    mstore(0x540, xor(b0, and(not(b1), b2)))
                    mstore(0x560, xor(b1, and(not(b2), b3)))
                    mstore(0x580, xor(b2, and(not(b3), b4)))
                    mstore(0x5a0, xor(b3, and(not(b4), b0)))
                    mstore(0x5c0, xor(b4, and(not(b0), b1)))
                }
                {
                    let b0 := and(xor(mload(0x880), d4), 0xffffffffffffffff)
                    b0 := or(shl(27, b0), shr(37, b0))
                    let b1 := and(xor(mload(0x8a0), d0), 0xffffffffffffffff)
                    b1 := or(shl(36, b1), shr(28, b1))
                    let b2 := and(xor(mload(0x960), d1), 0xffffffffffffffff)
                    b2 := or(shl(10, b2), shr(54, b2))
                    let b3 := and(xor(mload(0xa20), d2), 0xffffffffffffffff)
                    b3 := or(shl(15, b3), shr(49, b3))
                    let b4 := and(xor(mload(0xae0), d3), 0xffffffffffffffff)
                    b4 := or(shl(56, b4), shr(8, b4))
                    mstore(0x5e0, xor(b0, and(not(b1), b2)))
                    mstore(0x600, xor(b1, and(not(b2), b3)))
                    mstore(0x620, xor(b2, and(not(b3), b4)))
                    mstore(0x640, xor(b3, and(not(b4), b0)))
                    mstore(0x660, xor(b4, and(not(b0), b1)))
                }
                {
                    let b0 := and(xor(mload(0x840), d2), 0xffffffffffffffff)
                    b0 := or(shl(62, b0), shr(2, b0))
                    let b1 := and(xor(mload(0x900), d3), 0xffffffffffffffff)
                    b1 := or(shl(55, b1), shr(9, b1))
                    let b2 := and(xor(mload(0x9c0), d4), 0xffffffffffffffff)
                    b2 := or(shl(39, b2), shr(25, b2))
                    let b3 := and(xor(mload(0x9e0), d0), 0xffffffffffffffff)
                    b3 := or(shl(41, b3), shr(23, b3))
                    let b4 := and(xor(mload(0xaa0), d1), 0xffffffffffffffff)
                    b4 := or(shl(2, b4), shr(62, b4))
                    mstore(0x680, xor(b0, and(not(b1), b2)))
                    mstore(0x6a0, xor(b1, and(not(b2), b3)))
                    mstore(0x6c0, xor(b2, and(not(b3), b4)))
                    mstore(0x6e0, xor(b3, and(not(b4), b0)))
                    mstore(0x700, xor(b4, and(not(b0), b1)))
                }
            }
            function keccakF() {
                for { let i := 0x100 } lt(i, 0x400) { i := add(i, 0x40) } {
                    kround12(mload(i))
                    kround21(mload(add(i, 0x20)))
                }
            }

            function kzero() {
                for { let p := 0x400 } lt(p, 0x720) { p := add(p, 0x20) } { mstore(p, 0) }
            }

            function lane(i) -> v {
                v := and(mload(add(0x400, shl(5, i))), 0xffffffffffffffff)
            }

            // byte-reverse a 64-bit value
            function rev64(v) -> r {
                v := or(shr(8, and(v, 0xff00ff00ff00ff00)), shl(8, and(v, 0x00ff00ff00ff00ff)))
                v := or(shr(16, and(v, 0xffff0000ffff0000)), shl(16, and(v, 0x0000ffff0000ffff)))
                r := or(shr(32, v), and(shl(32, v), 0xffffffff00000000))
            }

            // byte-reverse a 256-bit word
            function rev256(w) -> r {
                w := or(
                    shr(8, and(w, 0xff00ff00ff00ff00ff00ff00ff00ff00ff00ff00ff00ff00ff00ff00ff00ff00)),
                    shl(8, and(w, 0x00ff00ff00ff00ff00ff00ff00ff00ff00ff00ff00ff00ff00ff00ff00ff00ff))
                )
                w := or(
                    shr(16, and(w, 0xffff0000ffff0000ffff0000ffff0000ffff0000ffff0000ffff0000ffff0000)),
                    shl(16, and(w, 0x0000ffff0000ffff0000ffff0000ffff0000ffff0000ffff0000ffff0000ffff))
                )
                w := or(
                    shr(32, and(w, 0xffffffff00000000ffffffff00000000ffffffff00000000ffffffff00000000)),
                    shl(32, and(w, 0x00000000ffffffff00000000ffffffff00000000ffffffff00000000ffffffff))
                )
                w := or(
                    shr(64, and(w, 0xffffffffffffffff0000000000000000ffffffffffffffff0000000000000000)),
                    shl(64, and(w, 0x0000000000000000ffffffffffffffff0000000000000000ffffffffffffffff))
                )
                r := or(shr(128, w), shl(128, w))
            }

            // four lanes (i..i+3) of the state as 32 output bytes
            function stateWord(i) -> w {
                w := or(
                    or(shl(192, rev64(lane(i))), shl(128, rev64(lane(add(i, 1))))),
                    or(shl(64, rev64(lane(add(i, 2)))), rev64(lane(add(i, 3))))
                )
            }

            // SHAKE (domain 0x1f) absorb of `len` bytes at `ptr` with `rate` bytes per block; pads in place
            // (writes up to rate+32 bytes after the input). Leaves the state ready to squeeze.
            function shakeBytes(ptr, len, rate) {
                kzero()
                let padEnd := add(ptr, mul(add(div(len, rate), 1), rate))
                for { let p := add(ptr, len) } lt(p, padEnd) { p := add(p, 0x20) } { mstore(p, 0) }
                mstore8(add(ptr, len), 0x1f)
                let last := sub(padEnd, 1)
                mstore8(last, or(byte(0, mload(last)), 0x80))
                let nl := shl(5, shr(3, rate))
                for { let b := ptr } lt(b, padEnd) { b := add(b, rate) } {
                    for { let i := 0 } lt(i, nl) { i := add(i, 0x20) } {
                        let a := add(0x400, i)
                        mstore(a, xor(mload(a), rev64(shr(192, mload(add(b, shr(2, i)))))))
                    }
                    keccakF()
                }
            }

            // ---------------------------------------------------------------- NTT mod q
            function zeta(m) -> z {
                z := shr(224, mload(add(0xc00, shl(2, m))))
            }

            // FIPS 204 Algorithm 41, two layers per pass (radix 4). Lazy reduction: inputs may be unreduced
            // (< 2^60); each layer adds at most q, so outputs are < input bound + 8q.
            function ntt(p) {
                for { let L := 128 } L { L := shr(2, L) } {
                    let LB := shl(5, L)
                    let nb := div(128, L) // blocks of layer L
                    for { let b := 0 } lt(b, nb) { b := add(b, 1) } {
                        let s := add(p, mul(b, shl(1, LB)))
                        let m2 := add(shl(1, nb), shl(1, b))
                        nttBlock(s, add(s, shr(1, LB)), LB, zeta(add(nb, b)), zeta(m2), zeta(add(m2, 1)))
                    }
                }
            }

            // layers L and L/2 on one block of 2L coefficients (LB = 32 * L bytes)
            function nttBlock(j, e, LB, z1, z2, z3) {
                let HB := shr(1, LB)
                for {} lt(j, e) { j := add(j, 0x20) } {
                    let a0 := mload(j)
                    let a1 := mload(add(j, HB))
                    let a2 := mload(add(j, LB))
                    let a3 := mload(add(add(j, LB), HB))
                    let t := mulmod(z1, a2, 8380417)
                    a2 := sub(add(a0, 8380417), t)
                    a0 := add(a0, t)
                    t := mulmod(z1, a3, 8380417)
                    a3 := sub(add(a1, 8380417), t)
                    a1 := add(a1, t)
                    t := mulmod(z2, a1, 8380417)
                    mstore(add(j, HB), sub(add(a0, 8380417), t))
                    mstore(j, add(a0, t))
                    t := mulmod(z3, a3, 8380417)
                    mstore(add(add(j, LB), HB), sub(add(a2, 8380417), t))
                    mstore(add(j, LB), add(a2, t))
                }
            }

            // FIPS 204 Algorithm 42, two layers per pass. Inputs < 2^40 (sums double per layer, products are
            // reduced, and q * 2^56 is added before each subtraction); outputs reduced mod q.
            function intt(p) {
                for { let L := 1 } lt(L, 256) { L := shl(2, L) } {
                    let LB := shl(5, L)
                    let nc := div(64, L) // blocks of 4L coefficients
                    let mA := sub(div(256, L), 1)
                    let mC := sub(div(128, L), 1)
                    for { let c := 0 } lt(c, nc) { c := add(c, 1) } {
                        let s := add(p, mul(c, shl(2, LB)))
                        inttBlock(
                            s,
                            add(s, LB),
                            LB,
                            sub(8380417, zeta(sub(mA, shl(1, c)))),
                            sub(8380417, zeta(sub(sub(mA, 1), shl(1, c)))),
                            sub(8380417, zeta(sub(mC, c)))
                        )
                    }
                }
                let e := add(p, 0x2000)
                for { let j := p } lt(j, e) { j := add(j, 0x20) } { mstore(j, mulmod(mload(j), 8347681, 8380417)) }
            }

            // layers L and 2L on one block of 4L coefficients
            function inttBlock(j, e, LB, zA, zB, zC) {
                for {} lt(j, e) { j := add(j, 0x20) } {
                    let p2 := add(j, shl(1, LB))
                    let a0 := mload(j)
                    let a1 := mload(add(j, LB))
                    let a2 := mload(p2)
                    let a3 := mload(add(p2, LB))
                    let t := a0
                    a0 := add(t, a1)
                    a1 := mulmod(zA, sub(add(t, 0x7fe00100000000000000), a1), 8380417)
                    t := a2
                    a2 := add(t, a3)
                    a3 := mulmod(zB, sub(add(t, 0x7fe00100000000000000), a3), 8380417)
                    mstore(j, add(a0, a2))
                    mstore(p2, mulmod(zC, sub(add(a0, 0x7fe00100000000000000), a2), 8380417))
                    mstore(add(j, LB), add(a1, a3))
                    mstore(add(p2, LB), mulmod(zC, sub(add(a1, 0x7fe00100000000000000), a3), 8380417))
                }
            }

            // ---------------------------------------------------------------- sampling
            // RejNTTPoly(rho || s || r) (FIPS 204 Algorithms 30 and 32) into the poly at `dst`.
            // `rs` = s | r << 8. rho is taken from the 4 lanes at 0x1080.
            function expandPoly(rs, dst) {
                let Q := 8380417
                mstore(0x400, mload(0x1080))
                mstore(0x420, mload(0x10a0))
                mstore(0x440, mload(0x10c0))
                mstore(0x460, mload(0x10e0))
                mstore(0x480, or(rs, 0x1f0000))
                for { let p := 0x4a0 } lt(p, 0x720) { p := add(p, 0x20) } { mstore(p, 0) }
                mstore(0x680, 0x8000000000000000) // lane 20: last byte of the 168-byte block
                keccakF()
                let j := dst
                let lim := add(dst, 0x2000)
                for {} 1 {} {
                    for { let g := 0x400 } lt(g, 0x6a0) { g := add(g, 0x60) } {
                        let w :=
                            or(
                                or(
                                    and(mload(g), 0xffffffffffffffff),
                                    shl(64, and(mload(add(g, 0x20)), 0xffffffffffffffff))
                                ),
                                shl(128, and(mload(add(g, 0x40)), 0xffffffffffffffff))
                            )
                        for { let t := 0 } lt(t, 192) { t := add(t, 24) } {
                            let v := and(shr(t, w), 0x7fffff)
                            if lt(v, Q) {
                                mstore(j, v)
                                j := add(j, 0x20)
                            }
                        }
                        if iszero(lt(j, lim)) { leave }
                    }
                    keccakF()
                }
            }

            // SampleInBall(c~) (FIPS 204 Algorithm 29) into the zeroed poly at 0xc000 (coefficients 0, 1, q-1).
            function sampleInBall(ctOff) {
                calldatacopy(0x12400, ctOff, 32)
                shakeBytes(0x12400, 32, 136)
                let signs := lane(0)
                let pos := 8
                for { let i := 217 } lt(i, 256) { i := add(i, 1) } {
                    let j := 256
                    for {} gt(j, i) {} {
                        if eq(pos, 136) {
                            keccakF()
                            pos := 0
                        }
                        j := and(shr(shl(3, and(pos, 7)), mload(add(0x400, shl(5, shr(3, pos))))), 0xff)
                        pos := add(pos, 1)
                    }
                    let pj := add(0xc000, shl(5, j))
                    mstore(add(0xc000, shl(5, i)), mload(pj))
                    mstore(pj, add(1, mul(and(shr(sub(i, 217), signs), 1), 8380415)))
                }
            }

            // ---------------------------------------------------------------- decoding
            // t1[r] (10-bit, little-endian bit order) * 2^13 into the poly at 0xe000 (overruns by 8 words).
            function unpackT1(off) {
                for { let g := 0 } lt(g, 11) { g := add(g, 1) } {
                    let w := rev256(calldataload(add(off, mul(30, g))))
                    let d := add(0xe000, mul(768, g))
                    for { let t := 0 } lt(t, 240) { t := add(t, 10) } {
                        mstore(d, shl(13, and(shr(t, w), 0x3ff)))
                        d := add(d, 0x20)
                    }
                }
            }

            // z[s] (18-bit, value gamma1 - u) as z mod q (unreduced) into `dst`; returns 1 if ||z||inf >= gamma1 - beta.
            function zCoeffs(w, d, n) -> bad, dEnd {
                for { let t := 0 } lt(t, n) { t := add(t, 18) } {
                    let u := and(shr(t, w), 0x3ffff)
                    // in range iff 79 <= u <= 262065, i.e. |gamma1 - u| < gamma1 - beta
                    bad := or(bad, gt(sub(u, 79), 261986))
                    mstore(d, sub(8511489, u)) // q + gamma1 - u
                    d := add(d, 0x20)
                }
                dEnd := d
            }

            function unpackZ(off, dst) -> bad {
                let d := dst
                for { let g := 0 } lt(g, 21) { g := add(g, 1) } {
                    let b, e := zCoeffs(rev256(calldataload(add(off, mul(27, g)))), d, 216)
                    bad := or(bad, b)
                    d := e
                }
                let b2, e2 := zCoeffs(rev256(calldataload(add(off, 567))), d, 72)
                bad := or(bad, b2)
            }

            // HintBitUnpack (FIPS 204 Algorithm 21) into 4 bitmask words at 0x1000. Returns 1 if malformed.
            function unpackHints(hOff) -> bad {
                let idx := 0
                for { let i := 0 } lt(i, 4) { i := add(i, 1) } {
                    let cnt := byte(0, calldataload(add(hOff, add(80, i))))
                    if or(lt(cnt, idx), gt(cnt, 80)) {
                        bad := 1
                        leave
                    }
                    let first := idx
                    let prev := 0
                    let mask := 0
                    for {} lt(idx, cnt) { idx := add(idx, 1) } {
                        let p := byte(0, calldataload(add(hOff, idx)))
                        if gt(idx, first) {
                            if iszero(lt(prev, p)) {
                                bad := 1
                                leave
                            }
                        }
                        prev := p
                        mask := or(mask, shl(p, 1))
                    }
                    mstore(add(0x1000, shl(5, i)), mask)
                }
                for {} lt(idx, 80) { idx := add(idx, 1) } {
                    if byte(0, calldataload(add(hOff, idx))) {
                        bad := 1
                        leave
                    }
                }
            }

            // ---------------------------------------------------------------- arithmetic helpers
            // UseHint (FIPS 204 Algorithm 40) with gamma2 = (q-1)/88; r in [0, q).
            function useHint(r, h) -> r1 {
                let rr := mod(r, 190464)
                let pos := 0
                switch gt(rr, 95232)
                case 1 { r1 := add(div(r, 190464), 1) }
                default {
                    r1 := div(r, 190464)
                    pos := gt(rr, 0)
                }
                if eq(r1, 44) {
                    r1 := 0
                    pos := 0
                }
                if h {
                    switch pos
                    case 1 { r1 := mod(add(r1, 1), 44) }
                    default { r1 := mod(add(r1, 43), 44) }
                }
            }

            // ACC = sum over s of A-hat[r][s] o z-hat[s] - c-hat o t1-hat. `aSrc` is a memory poly (direct mode) or
            // a calldata offset of 256 x 3-byte coefficients (expanded mode).
            function mulAccMem(src, z, first) {
                let Q := 8380417
                switch first
                case 1 {
                    for { let j := 0 } lt(j, 0x2000) { j := add(j, 0x20) } {
                        mstore(add(0xa000, j), mulmod(mload(add(src, j)), mload(add(z, j)), Q))
                    }
                }
                default {
                    for { let j := 0 } lt(j, 0x2000) { j := add(j, 0x20) } {
                        let a := add(0xa000, j)
                        mstore(a, add(mload(a), mulmod(mload(add(src, j)), mload(add(z, j)), Q)))
                    }
                }
            }

            // expanded mode: ACC = sum_s A-hat[r][s] o z-hat[s] - c-hat o t1-hat[r], all from calldata in one pass
            function rowAccCd(a, t) {
                for { let j := 0 } lt(j, 0x2000) { j := add(j, 0x20) } {
                    let acc := mulmod(shr(232, calldataload(a)), mload(add(0x2000, j)), 8380417)
                    acc := add(acc, mulmod(shr(232, calldataload(add(a, 768))), mload(add(0x4000, j)), 8380417))
                    acc := add(acc, mulmod(shr(232, calldataload(add(a, 1536))), mload(add(0x6000, j)), 8380417))
                    acc := add(acc, mulmod(shr(232, calldataload(add(a, 2304))), mload(add(0x8000, j)), 8380417))
                    mstore(
                        add(0xa000, j),
                        sub(add(acc, 8380417), mulmod(shr(232, calldataload(t)), mload(add(0xc000, j)), 8380417))
                    )
                    a := add(a, 3)
                    t := add(t, 3)
                }
            }

            function subCtMem(t) {
                let Q := 8380417
                for { let j := 0 } lt(j, 0x2000) { j := add(j, 0x20) } {
                    let a := add(0xa000, j)
                    mstore(a, sub(add(mload(a), Q), mulmod(mload(add(0xc000, j)), mload(add(t, j)), Q)))
                }
            }

            // write a poly as 256 x 3-byte big-endian coefficients mod q (ascending writes; overruns 29 bytes)
            function packPoly(src, dst) {
                for { let j := 0 } lt(j, 0x2000) { j := add(j, 0x20) } {
                    mstore(dst, shl(232, mod(mload(add(src, j)), 8380417)))
                    dst := add(dst, 3)
                }
            }

            // UseHint on the accumulator (row r) and w1Encode (6 bits per coefficient) as 24 lanes.
            function hintEncode(r) {
                let hm := mload(add(0x1000, shl(5, r)))
                let dst := add(0x1200, mul(r, 768)) // lane 8 + 24 r
                let src := 0xa000
                for { let g := 0 } lt(g, 8) { g := add(g, 1) } {
                    let w := 0
                    for { let t := 0 } lt(t, 192) { t := add(t, 6) } {
                        // HighBits fast path: r1 = floor((r + gamma2 - 1) / (2 gamma2)) mod 44
                        let x := mload(src)
                        let v := mod(div(add(x, 95231), 190464), 44)
                        if and(hm, 1) { v := useHint(x, 1) }
                        w := or(w, shl(t, v))
                        hm := shr(1, hm)
                        src := add(src, 0x20)
                    }
                    mstore(dst, and(w, 0xffffffffffffffff))
                    mstore(add(dst, 0x20), and(shr(64, w), 0xffffffffffffffff))
                    mstore(add(dst, 0x40), shr(128, w))
                    dst := add(dst, 0x60)
                }
            }

            function setRho(off) {
                for { let i := 0 } lt(i, 4) { i := add(i, 1) } {
                    mstore(add(0x1080, shl(5, i)), rev64(shr(192, calldataload(add(off, shl(3, i))))))
                }
            }

            function retBool(v) {
                mstore(0, v)
                return(0, 0x20)
            }

            // ---------------------------------------------------------------- main
            mstore(0x100, 0x0000000000000001)
            mstore(0x120, 0x0000000000008082)
            mstore(0x140, 0x800000000000808a)
            mstore(0x160, 0x8000000080008000)
            mstore(0x180, 0x000000000000808b)
            mstore(0x1a0, 0x0000000080000001)
            mstore(0x1c0, 0x8000000080008081)
            mstore(0x1e0, 0x8000000000008009)
            mstore(0x200, 0x000000000000008a)
            mstore(0x220, 0x0000000000000088)
            mstore(0x240, 0x0000000080008009)
            mstore(0x260, 0x000000008000000a)
            mstore(0x280, 0x000000008000808b)
            mstore(0x2a0, 0x800000000000008b)
            mstore(0x2c0, 0x8000000000008089)
            mstore(0x2e0, 0x8000000000008003)
            mstore(0x300, 0x8000000000008002)
            mstore(0x320, 0x8000000000000080)
            mstore(0x340, 0x000000000000800a)
            mstore(0x360, 0x800000008000000a)
            mstore(0x380, 0x8000000080008081)
            mstore(0x3a0, 0x8000000000008080)
            mstore(0x3c0, 0x0000000080000001)
            mstore(0x3e0, 0x8000000080008008)

            mstore(add(0xc00, 0), 0x0000000100495e020039756700396569004f062b0053df73004fe033004f066b)
            mstore(add(0xc00, 32), 0x0076b1ae00360dd50028edb000207fe4003972830070894a00088192006d3dc8)
            mstore(add(0xc00, 64), 0x004c72940041e0b40028a3d20066528a004a18a700794034000a52ee006b7d81)
            mstore(add(0xc00, 96), 0x004e9f1d001a2877002571df001649ee007611bd00492bb7002af6970022d8d5)
            mstore(add(0xc00, 128), 0x0036f72a0030911e0029d13f004926730050685f002010a2003887f70011b2c3)
            mstore(add(0xc00, 160), 0x000603a4000e2bed0010b72c004a5f35001f9d1500428cd4003177f40020e612)
            mstore(add(0xc00, 192), 0x00341c1d001ad873007366810049553f003952f60062564a0065ad0500439a1c)
            mstore(add(0xc00, 224), 0x0053aa5f0030b62200087f38003b0e6d002c83da001c496e00330e2b001c5b70)
            mstore(add(0xc00, 256), 0x002ee3f100137eb90057a930003ac6ef003fd54c004eb2ea00503ee1007bb175)
            mstore(add(0xc00, 288), 0x002648b4001ef256001d90a20045a6d4002ae59b0052589c006ef1f5003f7288)
            mstore(add(0xc00, 320), 0x0017510200075d59001187ba0052aca900773e9e000296d8002592ec004cff12)
            mstore(add(0xc00, 352), 0x00404ce8004aa582001e54e6004f16c1001a7e790003978f004e48170031b859)
            mstore(add(0xc00, 384), 0x005884cc001b4827005b63d0005d787a0035225e00400c7e006c09d1005bd532)
            mstore(add(0xc00, 416), 0x006bc4d300258ecb002e534c00097a6c003b8820006d285c002ca4f800337caa)
            mstore(add(0xc00, 448), 0x0014b2a0005585360028f1860055795d004af67000234a860075e8260078de66)
            mstore(add(0xc00, 480), 0x0005528c007adf59000f6e17005bf3da00459b7e00628b34005dbecb001a9e7b)
            mstore(add(0xc00, 512), 0x000006d9006257c500574b3c0069a8ef002898380064b5fe007ef8f5002a4e78)
            mstore(add(0xc00, 544), 0x00120a23000154a80009b7ff00435e8700437ff8005cd5b4004dc04e004728af)
            mstore(add(0xc00, 576), 0x007f735d000c8d0d000f66d5005a6d800061ab9800185d9600437f3100468298)
            mstore(add(0xc00, 608), 0x00662960004bd5790028de0600465d8d0049b0e30009b434007c0db3005a68b0)
            mstore(add(0xc00, 640), 0x00409ba90064d3d50021762a0065859100246e390048c39b007bc759004f5859)
            mstore(add(0xc00, 672), 0x00392db2002309230012eb6700454df20030c31c002854240013232e007faf80)
            mstore(add(0xc00, 704), 0x002dbfcb00022a0b007e832c0026587a006b337500095b76006be1cc005e061e)
            mstore(add(0xc00, 736), 0x0078e00d00628c37003da604004ae53c001f1d68006330bb007361b8005ea06c)
            mstore(add(0xc00, 768), 0x00671ac700201fc6005ba4ff0060d7720008f201006de02400080e6d0056038e)
            mstore(add(0xc00, 800), 0x00695688001e6d3e002603bd006a9dfa0007c017006dbfd40074d0bd0063e1e3)
            mstore(add(0xc00, 832), 0x00519573007ab60d002867ba002decd40058018c003f4cf5000b700900427e23)
            mstore(add(0xc00, 864), 0x003cbd370027333300673957001a4b5d00196926001ef2060011c14e004c76c8)
            mstore(add(0xc00, 896), 0x003cf42f007fb19a006af66c002e1669003352d6000347600008526000741e78)
            mstore(add(0xc00, 928), 0x002f6316006f0a110007c0f100776d0b000d1ff000345824000223d40068c559)
            mstore(add(0xc00, 960), 0x005e8885002faa320023fc65005e69420051e0ed0065adb3002ca5e60079e1fe)
            mstore(add(0xc00, 992), 0x007b40640035e1dd00433aac00464ade001cfe140073f1ce0010170e0074b6d7)

            if eq(mode, 2) {
                // ---------- expandKey
                if iszero(eq(kLen, 1312)) {
                    mstore(0, shl(224, 0x637297a4)) // InvalidPublicKeyLength()
                    revert(0, 4)
                }
                setRho(kOff)
                let out := 0x12440 // data start (0x12400: offset word, 0x12420: length)
                for { let r := 0 } lt(r, 4) { r := add(r, 1) } {
                    for { let s := 0 } lt(s, 4) { s := add(s, 1) } {
                        expandPoly(or(s, shl(8, r)), 0x10000)
                        packPoly(0x10000, add(add(out, 64), mul(768, add(shl(2, r), s))))
                    }
                }
                for { let r := 0 } lt(r, 4) { r := add(r, 1) } {
                    unpackT1(add(add(kOff, 32), mul(320, r)))
                    ntt(0xe000)
                    packPoly(0xe000, add(add(out, 12352), mul(768, r)))
                }
                calldatacopy(0x16400, kOff, 1312)
                shakeBytes(0x16400, 1312, 136)
                mstore(out, stateWord(0))
                mstore(add(out, 0x20), stateWord(4))
                mstore(0x12400, 0x20)
                mstore(0x12420, 15424)
                return(0x12400, 15488)
            }

            // ---------- verify / verifyExpanded
            if iszero(eq(sLen, 2420)) { retBool(0) }
            if gt(cLen, 255) { retBool(0) }
            switch mode
            case 0 { if iszero(eq(kLen, 1312)) { retBool(0) } }
            default { if iszero(eq(kLen, 15424)) { retBool(0) } }

            if unpackHints(add(sOff, 2336)) { retBool(0) }
            for { let s := 0 } lt(s, 4) { s := add(s, 1) } {
                let zp := add(0x2000, shl(13, s))
                if unpackZ(add(add(sOff, 32), mul(576, s)), zp) { retBool(0) }
                ntt(zp)
            }

            // tr -> buffer[0..64)
            switch mode
            case 0 {
                calldatacopy(0x12400, kOff, 1312)
                shakeBytes(0x12400, 1312, 136)
                mstore(0x12400, stateWord(0))
                mstore(0x12420, stateWord(4))
            }
            default { calldatacopy(0x12400, kOff, 64) }
            // mu = H(tr || 0 || |ctx| || ctx || M, 64)
            mstore8(0x12440, 0)
            mstore8(0x12441, cLen)
            calldatacopy(0x12442, cOff, cLen)
            calldatacopy(add(0x12442, cLen), mOff, mLen)
            shakeBytes(0x12400, add(66, add(cLen, mLen)), 136)
            for { let i := 0 } lt(i, 8) { i := add(i, 1) } { mstore(add(0x1100, shl(5, i)), lane(i)) }

            sampleInBall(sOff)
            ntt(0xc000)

            switch mode
            case 0 {
                setRho(kOff)
                for { let r := 0 } lt(r, 4) { r := add(r, 1) } {
                    for { let s := 0 } lt(s, 4) { s := add(s, 1) } {
                        expandPoly(or(s, shl(8, r)), 0x10000)
                        mulAccMem(0x10000, add(0x2000, shl(13, s)), iszero(s))
                    }
                    unpackT1(add(add(kOff, 32), mul(320, r)))
                    ntt(0xe000)
                    subCtMem(0xe000)
                    intt(0xa000)
                    hintEncode(r)
                }
            }
            default {
                for { let r := 0 } lt(r, 4) { r := add(r, 1) } {
                    rowAccCd(add(add(kOff, 64), mul(3072, r)), add(add(kOff, 12352), mul(768, r)))
                    intt(0xa000)
                    hintEncode(r)
                }
            }

            // c~' = H(mu || w1Encode(w1), 32): 104 lanes + padding = 7 blocks of 17 lanes
            mstore(0x1e00, 0x1f) // lane 104
            for { let p := 0x1e20 } lt(p, 0x1fc0) { p := add(p, 0x20) } { mstore(p, 0) }
            mstore(0x1fc0, 0x8000000000000000) // lane 118
            kzero()
            for { let b := 0x1100 } lt(b, 0x1fe0) { b := add(b, 0x220) } {
                for { let i := 0 } lt(i, 0x220) { i := add(i, 0x20) } {
                    let a := add(0x400, i)
                    mstore(a, xor(mload(a), mload(add(b, i))))
                }
                keccakF()
            }
            retBool(eq(stateWord(0), calldataload(sOff)))
        }
    }
}
