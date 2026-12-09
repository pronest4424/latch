// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title SLHDSASha2128sVerifier
/// @notice Stateless FIPS 205 SLH-DSA-SHA2-128s signature verification (pure mode, with context string).
/// @dev Written from the FIPS 205 text (August 2024). Parameters: n = 16, h = 63, d = 7, h' = 9, a = 12, k = 14,
///      lg_w = 4, m = 30. Hashes (security category 1, FIPS 205 section 11.2.1):
///        F, H, T_l(PK.seed, ADRS, M) = Trunc_16(SHA-256(PK.seed || 0^48 || ADRSc || M))
///        H_msg(R, PK.seed, PK.root, M) = MGF1-SHA-256(R || PK.seed || SHA-256(R || PK.seed || PK.root || M), 30)
///      with the 22-byte compressed address ADRSc. SHA-256 is the precompile at address 0x02.
///
///      Malformed input (public key not 32 bytes, signature not 7856 bytes, context longer than 255 bytes) makes
///      `verify` return false; it never reverts on input.
///
///      Memory map: 0x000 hash output, 0x100 hash input (PK.seed || 0^48 || ADRSc || data),
///      0x800 FORS roots / WOTS chain ends, 0x1000 H_msg input.
///      The ADRS is kept on the stack as a 176-bit integer laid out like ADRSc:
///      layer[168..176) tree[104..168) type[96..104) keypair[64..96) chain|height[32..64) hash|index[0..32).
contract SLHDSASha2128sVerifier {
    /// @notice Byte length of an SLH-DSA-SHA2-128s public key (PK.seed || PK.root).
    uint256 public constant PUBLIC_KEY_LENGTH = 32;
    /// @notice Byte length of an SLH-DSA-SHA2-128s signature.
    uint256 public constant SIGNATURE_LENGTH = 7856;

    /// @notice Verify an SLH-DSA-SHA2-128s signature over `message` with context `ctx` (FIPS 205 Algorithm 24).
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
        _run(kO, pk.length, mO, message.length, cO, ctx.length, sO, sig.length);
    }

    function _run(
        uint256 kOff,
        uint256 kLen,
        uint256 mOff,
        uint256 mLen,
        uint256 cOff,
        uint256 cLen,
        uint256 sOff,
        uint256 sLen
    ) private view {
        assembly {
            let HI := 0xffffffffffffffffffffffffffffffff00000000000000000000000000000000

            function retBool(v) {
                mstore(0, v)
                return(0, 0x20)
            }

            function sha(ptr, len) -> d {
                if iszero(staticcall(gas(), 2, ptr, len, 0, 0x20)) { revert(0, 0) }
                d := mload(0)
            }

            // F(PK.seed, ADRS, x); x and the result are 16-byte values in the high half of a word
            function hF(adrs, x) -> r {
                mstore(0x140, shl(80, adrs))
                mstore(0x156, x)
                r := and(sha(0x100, 102), 0xffffffffffffffffffffffffffffffff00000000000000000000000000000000)
            }

            // H(PK.seed, ADRS, l || r)
            function hH(adrs, l, r) -> o {
                mstore(0x140, shl(80, adrs))
                mstore(0x156, l)
                mstore(0x166, r)
                o := and(sha(0x100, 118), 0xffffffffffffffffffffffffffffffff00000000000000000000000000000000)
            }

            // T_l(PK.seed, ADRS, values at `src`, count `cnt`) (values are packed 16-byte strings)
            function hT(adrs, src, cnt) -> o {
                mstore(0x140, shl(80, adrs))
                let len := shl(4, cnt)
                for { let i := 0 } lt(i, len) { i := add(i, 0x20) } { mstore(add(0x156, i), mload(add(src, i))) }
                o := and(sha(0x100, add(86, len)), 0xffffffffffffffffffffffffffffffff00000000000000000000000000000000)
            }

            // climb an authentication path of `height` nodes from `node` at tree index `idx`.
            // `adrs` has height and index cleared; returns the root.
            function climb(adrs, node, idx, authOff, height) -> root {
                for { let j := 0 } lt(j, height) { j := add(j, 1) } {
                    let auth :=
                        and(
                            calldataload(add(authOff, shl(4, j))),
                            0xffffffffffffffffffffffffffffffff00000000000000000000000000000000
                        )
                    let odd := and(idx, 1)
                    idx := shr(1, idx)
                    let a := or(adrs, or(shl(32, add(j, 1)), idx))
                    switch odd
                    case 0 { node := hH(a, node, auth) }
                    default { node := hH(a, auth, node) }
                }
                root := node
            }

            // wots_pkFromSig (Algorithm 8): `adrs` is a WOTS_HASH address with the keypair set.
            function wotsPk(adrs, sigOff, m) -> pk {
                let csum := 0
                // 32 message nibbles, most significant first
                for { let i := 0 } lt(i, 32) { i := add(i, 1) } {
                    let nib := and(shr(sub(252, shl(2, i)), m), 0xf)
                    csum := add(csum, sub(15, nib))
                    mstore(add(0x800, shl(4, i)), chainF(adrs, i, nib, add(sigOff, shl(4, i))))
                }
                // checksum (12 bits, csum << 4 then 3 nibbles)
                for { let i := 32 } lt(i, 35) { i := add(i, 1) } {
                    let nib := and(shr(sub(16, shl(2, sub(i, 31))), shl(4, csum)), 0xf)
                    mstore(add(0x800, shl(4, i)), chainF(adrs, i, nib, add(sigOff, shl(4, i))))
                }
                // WOTS_PK address: type 1, keypair kept, chain/hash cleared
                let pkAdrs :=
                    or(
                        and(adrs, not(0xffffffffffffffffffffffffff)),
                        or(shl(96, 1), and(adrs, 0xffffffff0000000000000000))
                    )
                pk := hT(pkAdrs, 0x800, 35)
            }

            // chain(X, start, 15 - start) (Algorithm 5)
            function chainF(adrs, i, start, off) -> x {
                x := and(calldataload(off), 0xffffffffffffffffffffffffffffffff00000000000000000000000000000000)
                let a := or(adrs, shl(32, i))
                for { let s := start } lt(s, 15) { s := add(s, 1) } { x := hF(or(a, s), x) }
            }

            // ------------------------------------------------------------ input checks
            if iszero(eq(kLen, 32)) { retBool(0) }
            if iszero(eq(sLen, 7856)) { retBool(0) }
            if gt(cLen, 255) { retBool(0) }

            let seed := and(calldataload(kOff), HI)
            let root := and(calldataload(add(kOff, 16)), HI)
            let r := and(calldataload(sOff), HI)

            // ------------------------------------------------------------ H_msg
            // SHA-256(R || PK.seed || PK.root || M'), M' = 0x00 || |ctx| || ctx || M
            mstore(0x1000, r)
            mstore(0x1010, seed)
            mstore(0x1020, root)
            mstore(0x1030, shl(240, cLen)) // bytes 0x00, |ctx|
            calldatacopy(0x1032, cOff, cLen)
            calldatacopy(add(0x1032, cLen), mOff, mLen)
            let inner := sha(0x1000, add(0x32, add(cLen, mLen)))
            // MGF1-SHA-256(R || PK.seed || inner, 30): one block with counter 0
            mstore(0x1000, r)
            mstore(0x1010, seed)
            mstore(0x1020, inner)
            mstore(0x1040, 0)
            let digest := sha(0x1000, 68)

            let md := shr(88, digest) // 21 bytes = 168 bits
            let idxTree := and(shr(32, digest), 0x3fffffffffffff) // 7 bytes mod 2^54
            let idxLeaf := and(shr(16, digest), 0x1ff) // 2 bytes mod 2^9

            // hash input prefix: PK.seed || 0^48
            mstore(0x100, seed)
            mstore(0x120, 0)

            // ------------------------------------------------------------ FORS (Algorithm 17)
            // ADRS: layer 0, tree idxTree, type FORS_TREE (3), keypair idxLeaf
            let base := or(or(shl(104, idxTree), shl(96, 3)), shl(64, idxLeaf))
            for { let i := 0 } lt(i, 14) { i := add(i, 1) } {
                let idx := and(shr(sub(156, mul(12, i)), md), 0xfff)
                let treeIdx := or(shl(12, i), idx)
                let off := add(add(sOff, 16), mul(208, i))
                let leaf := hF(or(base, treeIdx), and(calldataload(off), HI))
                mstore(add(0x800, shl(4, i)), climb(base, leaf, treeIdx, add(off, 16), 12))
            }
            // FORS_ROOTS address: type 4, keypair idxLeaf
            let node := hT(or(or(shl(104, idxTree), shl(96, 4)), shl(64, idxLeaf)), 0x800, 14)

            // ------------------------------------------------------------ hypertree (Algorithm 13)
            let tree := idxTree
            let leafIdx := idxLeaf
            for { let j := 0 } lt(j, 7) { j := add(j, 1) } {
                if j {
                    leafIdx := and(tree, 0x1ff)
                    tree := shr(9, tree)
                }
                let xOff := add(add(sOff, 2928), mul(704, j))
                // xmss_pkFromSig (Algorithm 11)
                let lt_ := or(shl(168, j), shl(104, tree))
                node := wotsPk(or(lt_, shl(64, leafIdx)), xOff, node)
                node := climb(or(lt_, shl(96, 2)), node, leafIdx, add(xOff, 560), 9)
            }
            retBool(eq(node, root))
        }
    }
}
