// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IMLDSA44Verifier, ISLHDSAVerifier} from "./interfaces/IVerifiers.sol";

/// @title LatchBatchVerifier
/// @notice Stateless helper that checks several Latch signatures in one call and stops at the first one that
///         fails. Every entry uses the Latch context string "latch/v1".
/// @dev What this saves, and what it does not: each entry is still one STATICCALL into the shared verifier, so a
///      batch of N valid ML-DSA-44 signatures costs about N single verifications plus a small loop overhead. The
///      verifiers end their assembly with `return`, so sharing scratch memory across entries would need a rewrite
///      of the verifier itself; that is out of scope. The gain is the early exit: a batch that fails at entry k
///      never pays for entries k+1..N, and a hybrid entry skips SLH-DSA when ML-DSA already failed.
///      Real-verifier numbers: test/LatchBatchVerifier.t.sol (`test_real_*`, run with -vv).
contract LatchBatchVerifier {
    /// @notice One ML-DSA-44 signature. `key` is the 1,312-byte public key, or the 15,424-byte expanded key from
    ///         `expandKey` when `isExpanded` is true (cheaper to verify).
    struct Entry {
        bytes message;
        bytes key;
        bool isExpanded;
        bytes sig;
    }

    /// @notice One message signed with both ML-DSA-44 and SLH-DSA-SHA2-128s (a hybrid account signature).
    struct HybridEntry {
        bytes message;
        bytes mldsaKey;
        bool mldsaIsExpanded;
        bytes mldsaSig;
        bytes slhdsaKey;
        bytes slhdsaSig;
    }

    /// @notice FIPS 204/205 context string used by every Latch signature.
    bytes public constant CONTEXT = "latch/v1";

    IMLDSA44Verifier public immutable mldsaVerifier;
    ISLHDSAVerifier public immutable slhdsaVerifier;

    error EmptyBatch();

    constructor(IMLDSA44Verifier mldsaVerifier_, ISLHDSAVerifier slhdsaVerifier_) {
        mldsaVerifier = mldsaVerifier_;
        slhdsaVerifier = slhdsaVerifier_;
    }

    /// @notice Verify N ML-DSA-44 signatures. Returns false at the first invalid one.
    function verifyBatch(Entry[] calldata entries) external view returns (bool) {
        uint256 n = entries.length;
        if (n == 0) revert EmptyBatch();
        for (uint256 i = 0; i < n; ++i) {
            if (!_mldsa(entries[i].message, entries[i].key, entries[i].isExpanded, entries[i].sig)) return false;
        }
        return true;
    }

    /// @notice Verify one hybrid signature. ML-DSA runs first (it is the cheaper of the two); SLH-DSA only runs
    ///         if ML-DSA passed.
    function verifyHybrid(HybridEntry calldata entry) external view returns (bool) {
        return _hybrid(entry);
    }

    /// @notice Verify N hybrid signatures; returns false at the first invalid one.
    function verifyHybridBatch(HybridEntry[] calldata entries) external view returns (bool) {
        uint256 n = entries.length;
        if (n == 0) revert EmptyBatch();
        for (uint256 i = 0; i < n; ++i) {
            if (!_hybrid(entries[i])) return false;
        }
        return true;
    }

    function _hybrid(HybridEntry calldata e) internal view returns (bool) {
        if (!_mldsa(e.message, e.mldsaKey, e.mldsaIsExpanded, e.mldsaSig)) return false;
        return slhdsaVerifier.verify(e.slhdsaKey, e.message, CONTEXT, e.slhdsaSig);
    }

    function _mldsa(bytes calldata message, bytes calldata key, bool isExpanded, bytes calldata sig)
        internal
        view
        returns (bool)
    {
        return isExpanded
            ? mldsaVerifier.verifyExpanded(key, message, CONTEXT, sig)
            : mldsaVerifier.verify(key, message, CONTEXT, sig);
    }
}
