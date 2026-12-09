// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IMLDSA44Verifier, ISLHDSAVerifier} from "./interfaces/IVerifiers.sol";
import {LatchAccountBase} from "./LatchAccountBase.sol";

/// @title LatchHybridAccount
/// @notice Smart account that needs BOTH an ML-DSA-44 (FIPS 204, lattice) and an SLH-DSA-SHA2-128s
///         (FIPS 205, hash-based) signature over the same digest, so it stays safe if either scheme breaks.
contract LatchHybridAccount is LatchAccountBase {
    /// @notice The shared, stateless SLH-DSA-SHA2-128s verifier.
    ISLHDSAVerifier public immutable slhVerifier;

    bytes32 internal _slhPk;
    bytes32 internal _pendingRecoverySlhPk;

    event SlhKeyRotated(bytes32 indexed oldSlhPk, bytes32 indexed newSlhPk);

    error InvalidSlhPublicKey();

    constructor(IMLDSA44Verifier mldsaVerifier_, ISLHDSAVerifier slhVerifier_) LatchAccountBase(mldsaVerifier_) {
        slhVerifier = slhVerifier_;
    }

    /// @notice One-time setup, called by `LatchHybridFactory` in the deploying transaction.
    function initialize(
        bytes calldata mldsaPk,
        bytes32 slhPk,
        address guardian_,
        uint64 recoveryDelay_,
        uint256 dailyLimit_
    ) external {
        _initBase(guardian_, recoveryDelay_, dailyLimit_);
        _setMLDSAKey(mldsaPk);
        _setSlhKey(slhPk);
    }

    /// @notice keccak256("latch.hybrid.v1")
    function latchKind() external pure returns (bytes32) {
        return keccak256("latch.hybrid.v1");
    }

    /// @notice The SLH-DSA-SHA2-128s public key (PK.seed || PK.root).
    function slhPublicKey() external view returns (bytes32) {
        return _slhPk;
    }

    /// @notice SLH-DSA key proposed by a pending recovery (0 if none).
    function pendingRecoverySlhPublicKey() external view returns (bytes32) {
        return _recoveryEta == 0 ? bytes32(0) : _pendingRecoverySlhPk;
    }

    /// @notice Run `calls`; both signatures must verify over the same digest (context "latch/v1").
    function execute(Call[] calldata calls, uint64 deadline, bytes calldata mldsaSig, bytes calldata slhSig) external {
        bytes32 digest = _prepare(calls, deadline);
        if (!_verifyBoth(digest, mldsaSig, slhSig)) revert InvalidSignature();
        _run(calls, digest);
    }

    /// @notice ERC-1271 with sig = abi.encode(bytes mldsaSig, bytes slhSig). Malformed encodings revert.
    function isValidSignature(bytes32 hash, bytes calldata sig) external view returns (bytes4) {
        (bytes memory mldsaSig, bytes memory slhSig) = abi.decode(sig, (bytes, bytes));
        return _verifyBoth(erc1271Digest(hash), mldsaSig, slhSig) ? ERC1271_MAGIC : ERC1271_INVALID;
    }

    /// @notice Replace both keys. Only through a signed self-call inside `execute`.
    function rotateKeys(bytes calldata newMldsaPk, bytes32 newSlhPk) external onlySelf {
        _setMLDSAKey(newMldsaPk);
        _setSlhKey(newSlhPk);
    }

    /// @notice Guardian proposes new keys; `executeRecovery` installs them after `recoveryDelay`.
    function initiateRecovery(bytes calldata newMldsaPk, bytes32 newSlhPk) external {
        if (newMldsaPk.length != PK_LEN) revert InvalidPublicKey();
        if (newSlhPk == bytes32(0)) revert InvalidSlhPublicKey();
        _startRecovery(bytes.concat(newMldsaPk, newSlhPk), keccak256(newMldsaPk));
        _pendingRecoverySlhPk = newSlhPk;
    }

    function _verifyBoth(bytes32 digest, bytes memory mldsaSig, bytes memory slhSig) internal view returns (bool) {
        if (!_verifyMLDSA(digest, mldsaSig)) return false;
        return slhVerifier.verify(abi.encodePacked(_slhPk), abi.encodePacked(digest), CONTEXT, slhSig);
    }

    function _setSlhKey(bytes32 slhPk) internal {
        if (slhPk == bytes32(0)) revert InvalidSlhPublicKey();
        emit SlhKeyRotated(_slhPk, slhPk);
        _slhPk = slhPk;
    }

    function _applyRecovery(bytes memory blob) internal override {
        bytes memory pk = new bytes(PK_LEN);
        bytes32 slhPk;
        // blob = mldsaPk (1312 bytes, a multiple of 32) || slhPk (32 bytes)
        for (uint256 i; i < PK_LEN; i += 32) {
            assembly {
                mstore(add(add(pk, 0x20), i), mload(add(add(blob, 0x20), i)))
            }
        }
        assembly {
            slhPk := mload(add(add(blob, 0x20), 1312))
        }
        _setMLDSAKey(pk);
        _setSlhKey(slhPk);
    }

    function _clearRecovery() internal override {
        super._clearRecovery();
        _pendingRecoverySlhPk = bytes32(0);
    }
}
