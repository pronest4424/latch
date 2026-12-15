// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ISP1Verifier, IMLDSAProofVerifier} from "../interfaces/IProofVerifiers.sol";

/// @title LatchMLDSAProofVerifier
/// @notice Accepts an ML-DSA-44 signature *by proof*. The caller does not send the 2,420-byte signature or the
///         1,312-byte public key: it sends an SP1 Groth16 proof that the Latch guest program
///         (research/zk-mldsa-groth16/program) ran FIPS 204 ML-DSA-44.Verify(pk, digest, sig, ctx = "latch/v1")
///         and got `true`, where keccak256(pk) == keyHash.
///
///         Public values the guest commits (96 bytes), rebuilt here from the arguments:
///             abi.encode(bytes32 keccak256(pk), bytes32 digest, bool valid)
///         `valid` is always rebuilt as true, so a proof of a failed verification never matches. The context
///         string is a constant inside the guest, so it is bound by `PROGRAM_VKEY`.
///
///         Trust added on top of ML-DSA itself: the soundness of SP1 (RISC-V constraints, recursion, the BN254 wrap
///         circuit), the Groth16 setup of that wrap circuit, and the `SP1_VERIFIER` contract. Both are pinned
///         immutably: moving to another SP1 version means deploying a new verifier (and new accounts point to it).
///
///         Never reverts on bad input: a malformed proof, a wrong verifier selector or any failure inside the
///         SP1 verifier returns false.
contract LatchMLDSAProofVerifier is IMLDSAProofVerifier {
    /// @notice Gas forwarded to the SP1 verifier. A proof with points off the curve makes the BN254 precompiles
    ///         fail, and a failing precompile eats all the gas it was given; SP1VerifierGroth16 forwards gas(), so
    ///         without a cap one bad proof would burn about 63/64 of the caller's gas. A valid SP1 v6.1.0 proof used
    ///         226,030 gas in verifyProof (research/zk-mldsa-groth16/BENCHMARK.md), so 500,000 is more than 2x
    ///         headroom. Too little gas left for the cap only turns a valid proof into `false`, never the reverse.
    uint256 public constant VERIFY_GAS_LIMIT = 500_000;

    /// @notice An immutable SP1VerifierGroth16 deployment (not the upgradeable SP1VerifierGateway).
    ISP1Verifier public immutable SP1_VERIFIER;
    /// @notice The verification key (`vkey.bytes32()`) of the Latch ML-DSA-44 guest program.
    bytes32 public immutable PROGRAM_VKEY;

    error VerifierHasNoCode();
    error ZeroProgramVKey();

    constructor(ISP1Verifier sp1Verifier, bytes32 programVKey) {
        if (address(sp1Verifier).code.length == 0) revert VerifierHasNoCode();
        if (programVKey == bytes32(0)) revert ZeroProgramVKey();
        SP1_VERIFIER = sp1Verifier;
        PROGRAM_VKEY = programVKey;
    }

    /// @notice The exact public values a valid proof for (keyHash, digest) carries.
    function publicValues(bytes32 keyHash, bytes32 digest) public pure returns (bytes memory) {
        return abi.encode(keyHash, digest, true);
    }

    /// @inheritdoc IMLDSAProofVerifier
    function verifyProof(bytes32 keyHash, bytes32 digest, bytes calldata proof) external view returns (bool) {
        try SP1_VERIFIER.verifyProof{gas: VERIFY_GAS_LIMIT}(PROGRAM_VKEY, abi.encode(keyHash, digest, true), proof) {
            return true;
        } catch {
            return false;
        }
    }
}
