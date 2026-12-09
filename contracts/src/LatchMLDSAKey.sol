// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IMLDSA44Verifier} from "./interfaces/IVerifiers.sol";
import {SSTORE2} from "./utils/SSTORE2.sol";

/// @title LatchMLDSAKey
/// @notice Holds one ML-DSA-44 public key for a Latch contract. The key and its expanded form
///         (`IMLDSA44Verifier.expandKey`) are written once into a single SSTORE2 code blob:
///         blob = pk (1312 bytes) || ek (15424 bytes). Signatures are then checked with `verifyExpanded`,
///         which skips ExpandA and the hash of the public key (about 3x cheaper than `verify`).
abstract contract LatchMLDSAKey {
    /// @notice FIPS 204/205 context string of every Latch signature.
    bytes public constant CONTEXT = "latch/v1";
    uint256 internal constant PK_LEN = 1312;
    uint256 internal constant EK_LEN = 15424;

    /// @notice The shared, stateless ML-DSA-44 verifier.
    IMLDSA44Verifier public immutable mldsaVerifier;

    address internal _keyBlob;
    bytes32 internal _keyHash;

    /// @notice Emitted whenever the ML-DSA key is set (also on initialization, with oldKeyHash = 0).
    event KeyRotated(bytes32 indexed oldKeyHash, bytes32 indexed newKeyHash);

    error InvalidPublicKey();

    constructor(IMLDSA44Verifier verifier_) {
        mldsaVerifier = verifier_;
    }

    /// @notice keccak256 of the current ML-DSA-44 public key (the keyfile's `keyId`).
    function keyHash() public view returns (bytes32) {
        return _keyHash;
    }

    /// @notice The current ML-DSA-44 public key (1312 bytes).
    function publicKey() external view returns (bytes memory) {
        return SSTORE2.read(_keyBlob, 0, PK_LEN);
    }

    function _setMLDSAKey(bytes memory pk) internal {
        if (pk.length != PK_LEN) revert InvalidPublicKey();
        bytes memory ek = mldsaVerifier.expandKey(pk);
        address blob = SSTORE2.write(bytes.concat(pk, ek));
        bytes32 oldHash = _keyHash;
        bytes32 newHash = keccak256(pk);
        _keyBlob = blob;
        _keyHash = newHash;
        emit KeyRotated(oldHash, newHash);
    }

    function _verifyMLDSA(bytes32 digest, bytes memory sig) internal view returns (bool) {
        bytes memory ek = SSTORE2.read(_keyBlob, PK_LEN, EK_LEN);
        return mldsaVerifier.verifyExpanded(ek, abi.encodePacked(digest), CONTEXT, sig);
    }
}
