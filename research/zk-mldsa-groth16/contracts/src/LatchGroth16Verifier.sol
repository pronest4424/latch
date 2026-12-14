// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ISP1Verifier} from "@sp1-contracts/ISP1Verifier.sol";

/// @notice The `verify` function of Latch's `IMLDSA44Verifier` (contracts/src/interfaces/IVerifiers.sol),
/// with the identical ABI and selector. `verifyExpanded` / `expandKey` have no meaning here (there is no
/// expanded key: the proof replaces the lattice arithmetic), so this is not a full drop-in for that interface.
interface IMLDSA44Verify {
    function verify(bytes calldata pk, bytes calldata message, bytes calldata ctx, bytes calldata sig)
        external
        view
        returns (bool);
}

/// @title LatchGroth16Verifier (RESEARCH, NOT AUDITED, NOT DEPLOYED)
/// @notice Accepts an ML-DSA-44 signature *by proxy*: instead of the 2,420-byte signature, the `sig` slot carries
/// an SP1 Groth16 proof that the Latch guest program (research/zk-mldsa-groth16/program) ran FIPS 204
/// ML-DSA-44.Verify(pk, message, sig, ctx = "latch/v1") off-chain and got `true`.
///
/// Public values the guest commits (96 bytes), recomputed here from the call arguments:
///     abi.encode(bytes32 keccak256(pk), bytes32 digest, bool valid)
/// We always recompute with `valid = true`, so a proof of a *failed* verification never matches.
/// The context string is not part of the public values; it is a constant inside the guest, hence bound by
/// `PROGRAM_VKEY`. This contract only accepts ctx == "latch/v1" so the two cannot drift apart.
///
/// Malformed input and any failure of the SP1 verifier (bad proof, wrong verifier selector, wrong vk root,
/// out-of-gas inside the capped call, ...) return `false`; the function does not revert on bad input.
contract LatchGroth16Verifier is IMLDSA44Verify {
    /// @notice ML-DSA-44 public key length (FIPS 204, Table 2).
    uint256 public constant PK_LENGTH = 1312;
    /// @notice Latch signs a 32-byte digest.
    uint256 public constant MESSAGE_LENGTH = 32;
    /// @notice The FIPS 204 context string the guest uses.
    bytes8 public constant LATCH_CTX = "latch/v1";
    /// @notice Gas forwarded to the SP1 verifier. A proof whose curve points are malformed makes the BN254
    /// precompiles fail, and a failing precompile consumes all gas it was given; SP1VerifierGroth16 forwards
    /// `gas()`, so without a cap one bad proof would burn ~63/64 of the caller's gas. A valid v6.0.0 proof
    /// used 221,635 gas inside verifyProof (BENCHMARK.md), so 500,000 leaves >2x headroom. If precompiles are repriced
    /// upward this must be revisited (a too-low cap turns valid proofs into `false`, never into acceptance).
    uint256 public constant VERIFY_GAS_LIMIT = 500_000;

    /// @notice The SP1 verifier. Point it at a specific, immutable SP1VerifierGroth16 deployment (not the
    /// upgradeable SP1VerifierGateway) so the circuit version cannot change under the account.
    ISP1Verifier public immutable SP1_VERIFIER;
    /// @notice The verification key (vkey.bytes32()) of the Latch ML-DSA-44 guest program.
    bytes32 public immutable PROGRAM_VKEY;

    error VerifierHasNoCode();
    error ZeroProgramVKey();

    constructor(ISP1Verifier sp1Verifier, bytes32 programVKey) {
        if (address(sp1Verifier).code.length == 0) revert VerifierHasNoCode();
        if (programVKey == bytes32(0)) revert ZeroProgramVKey();
        SP1_VERIFIER = sp1Verifier;
        PROGRAM_VKEY = programVKey;
    }

    /// @notice The exact public values a valid proof for (pk, digest) must carry.
    function expectedPublicValues(bytes calldata pk, bytes32 digest) public pure returns (bytes memory) {
        return abi.encode(keccak256(pk), digest, true);
    }

    /// @inheritdoc IMLDSA44Verify
    /// @param pk 1,312-byte ML-DSA-44 public key.
    /// @param message the 32-byte digest Latch signs.
    /// @param ctx must be "latch/v1".
    /// @param sig the SP1 Groth16 proof bytes (`proof.bytes()` from the SP1 SDK), not an ML-DSA signature.
    function verify(bytes calldata pk, bytes calldata message, bytes calldata ctx, bytes calldata sig)
        external
        view
        returns (bool)
    {
        if (ctx.length != 8 || bytes8(ctx) != LATCH_CTX) return false;
        if (message.length != MESSAGE_LENGTH || pk.length != PK_LENGTH) return false;

        bytes memory publicValues = abi.encode(keccak256(pk), bytes32(message), true);
        try SP1_VERIFIER.verifyProof{gas: VERIFY_GAS_LIMIT}(PROGRAM_VKEY, publicValues, sig) {
            return true;
        } catch {
            return false;
        }
    }
}
