// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice The one function of Succinct's `ISP1Verifier` (github.com/succinctlabs/sp1-contracts, MIT) that Latch calls.
///         Reverts when the proof is not valid for (programVKey, publicValues).
interface ISP1Verifier {
    function verifyProof(bytes32 programVKey, bytes calldata publicValues, bytes calldata proofBytes) external view;
}

/// @notice `ISP1VerifierWithHash` from the same repository: the hash that identifies a verifier version. The first four
///         bytes of every proof for that verifier are this hash's first four bytes.
interface ISP1VerifierWithHash is ISP1Verifier {
    function VERIFIER_HASH() external pure returns (bytes32);
}

/// @notice Checks a zero-knowledge proof that an ML-DSA-44 signature (FIPS 204, ctx "latch/v1") by the key with
///         keccak256 `keyHash` over the 32-byte `digest` verified. See `LatchMLDSAProofVerifier`.
interface IMLDSAProofVerifier {
    function verifyProof(bytes32 keyHash, bytes32 digest, bytes calldata proof) external view returns (bool);
}
