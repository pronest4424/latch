// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IMLDSA44Verifier} from "./interfaces/IVerifiers.sol";
import {LatchController} from "./LatchController.sol";
import {SSTORE2} from "./utils/SSTORE2.sol";

/// @title LatchControllerV2
/// @notice `LatchController` plus a break-glass pause. Everything from v1 is unchanged (queue, cancel, execute,
///         delay, key rotation, same digest and the same latchKind); v2 adds a second, separate ML-DSA-44 key, the
///         cold key, that can do exactly one thing without waiting for the timelock: call `pause()` on a target.
///
///         Why: when a bug is found in a protected contract, a pause that has to wait out a 1-day timelock is too
///         late. The cold key halts the contract in one block, and only halts it. It cannot unpause, upgrade, move
///         funds or change the controller: the call is always `pause()` with no arguments and no value. Unpausing
///         and every other response still go through the normal queue and delay.
///
///         The cold key is off by default. It is set, rotated or cleared with `setColdKey`, which (like `setDelay`
///         and `rotateKey`) is a queued op on the controller itself, so changing it is public and delayed.
///
///         v1 controllers already deployed are not affected and cannot be upgraded to v2 (they are ERC-1167
///         clones); deploy a v2 controller with `LatchControllerV2Factory` and move ownership to it with a queued op.
/// @dev Break-glass digest:
///        digest = keccak256(abi.encode(TAG_CONTROLLER, block.chainid, address(this), breakGlassNonce,
///                                      ACTION_BREAK_GLASS_PAUSE, target))
///      It has the same shape as the v1 op digest, with action 3 and the target address in the last word, and it
///      uses its own nonce, so a pause signature can never be replayed as a queue or cancel, or the other way round.
///      Storage is appended after v1's, so the v1 layout is untouched.
contract LatchControllerV2 is LatchController {
    /// @notice Break-glass pause action (signed by the cold key only).
    uint8 public constant ACTION_BREAK_GLASS_PAUSE = 3;
    /// @notice `pause()`, the only call the break-glass path can make.
    bytes4 public constant PAUSE_SELECTOR = 0x8456cb59;

    bytes32 internal _coldKeyHash;
    address internal _coldKeyBlob;
    uint256 internal _breakGlassNonce;

    event ColdKeySet(bytes32 indexed oldColdKeyHash, bytes32 indexed newColdKeyHash);
    event BreakGlassPauseExecuted(address indexed target, uint256 indexed breakGlassNonce, bytes32 digest);

    error ColdKeyNotSet();
    error ColdKeyIsHotKey();
    error BreakGlassNoCode(address target);
    error BreakGlassCallFailed(bytes returnData);

    constructor(IMLDSA44Verifier mldsaVerifier_) LatchController(mldsaVerifier_) {}

    // ------------------------------------------------------------------ views

    /// @notice keccak256 of the cold key's ML-DSA-44 public key, or zero when break-glass is off.
    function coldKeyHash() external view returns (bytes32) {
        return _coldKeyHash;
    }

    /// @notice The cold key's ML-DSA-44 public key (1312 bytes), or empty when break-glass is off.
    function coldPublicKey() external view returns (bytes memory) {
        if (_coldKeyBlob == address(0)) return "";
        return SSTORE2.read(_coldKeyBlob, 0, PK_LEN);
    }

    /// @notice The nonce the next break-glass signature must use.
    function breakGlassNonce() external view returns (uint256) {
        return _breakGlassNonce;
    }

    /// @notice The digest the cold key signs to pause `target` at the current break-glass nonce.
    function breakGlassDigest(address target) public view returns (bytes32) {
        return keccak256(
            abi.encode(TAG_CONTROLLER, block.chainid, address(this), _breakGlassNonce, ACTION_BREAK_GLASS_PAUSE, target)
        );
    }

    // ------------------------------------------------------------------ break-glass

    /// @notice Call `pause()` on `target` now, authorised by the cold key. Anyone may submit the signature.
    ///         Each signature works once (the break-glass nonce advances). Reverts if the target has no code or
    ///         its `pause()` reverts (for example because the controller is not its pauser).
    function breakGlassPause(address target, bytes calldata coldSig) external {
        if (_coldKeyBlob == address(0)) revert ColdKeyNotSet();
        if (target.code.length == 0) revert BreakGlassNoCode(target);

        uint256 usedNonce = _breakGlassNonce;
        bytes32 digest = breakGlassDigest(target);
        if (!_verifyColdKey(digest, coldSig)) revert InvalidSignature();
        unchecked {
            _breakGlassNonce = usedNonce + 1;
        }

        (bool ok, bytes memory ret) = target.call(abi.encodeWithSelector(PAUSE_SELECTOR));
        if (!ok) revert BreakGlassCallFailed(ret);
        emit BreakGlassPauseExecuted(target, usedNonce, digest);
    }

    // ------------------------------------------------------------------ self op (queued on target == this)

    /// @notice Set, rotate or clear (empty bytes) the cold key. Only callable through a queued op.
    /// @dev The cold key must differ from the controller's main key; keep it offline and use it only for pauses.
    function setColdKey(bytes calldata newColdPk) external onlySelf {
        bytes32 old = _coldKeyHash;
        if (newColdPk.length == 0) {
            _coldKeyBlob = address(0);
            _coldKeyHash = bytes32(0);
            emit ColdKeySet(old, bytes32(0));
            return;
        }
        if (newColdPk.length != PK_LEN) revert InvalidPublicKey();
        bytes32 newHash = keccak256(newColdPk);
        if (newHash == _keyHash) revert ColdKeyIsHotKey();
        bytes memory ek = mldsaVerifier.expandKey(newColdPk);
        _coldKeyBlob = SSTORE2.write(bytes.concat(newColdPk, ek));
        _coldKeyHash = newHash;
        emit ColdKeySet(old, newHash);
    }

    function _verifyColdKey(bytes32 digest, bytes memory sig) internal view returns (bool) {
        bytes memory ek = SSTORE2.read(_coldKeyBlob, PK_LEN, EK_LEN);
        return mldsaVerifier.verifyExpanded(ek, abi.encodePacked(digest), CONTEXT, sig);
    }
}
