// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IMLDSA44Verifier} from "./interfaces/IVerifiers.sol";
import {LatchMLDSAKey} from "./LatchMLDSAKey.sol";

/// @title LatchController
/// @notice Timelocked admin controller with an ML-DSA-44 key. Make it the `owner` / `DEFAULT_ADMIN_ROLE` /
///         ProxyAdmin owner of the contracts it protects. Every admin action is queued with a signature,
///         becomes public in the `Queued` event (full calldata), waits `delay`, and can then be executed by anyone
///         within `GRACE`. A queued action can be cancelled with a signature.
/// @dev Digest (docs/spec.md):
///        opId   = keccak256(abi.encode(target, value, keccak256(data), salt))
///        digest = keccak256(abi.encode(TAG_CONTROLLER, block.chainid, address(this), nonce, action, opId))
///      action 1 = QUEUE, 2 = CANCEL; the nonce is consumed by queue and cancel.
///      Changing the delay or rotating the key is itself a queued op with target == address(this).
contract LatchController is LatchMLDSAKey {
    bytes32 public constant TAG_CONTROLLER = keccak256("latch.controller.v1");
    uint8 public constant ACTION_QUEUE = 1;
    uint8 public constant ACTION_CANCEL = 2;
    uint64 public constant GRACE = 14 days;
    uint64 public constant MIN_DELAY = 1 hours;
    uint64 public constant MAX_DELAY = 30 days;

    /// @notice Op status as returned by `getOp`.
    uint8 public constant STATUS_UNSET = 0;
    uint8 public constant STATUS_QUEUED = 1;
    uint8 public constant STATUS_DONE = 2;
    uint8 public constant STATUS_CANCELLED = 3;

    struct Op {
        uint8 status;
        uint64 eta;
    }

    bool private _initialized;
    uint64 internal _delay;
    uint256 internal _nonce;
    mapping(bytes32 => Op) internal _ops;

    event Initialized(bytes32 indexed keyHash, uint64 delay);
    event Queued(bytes32 indexed opId, address indexed target, uint256 value, bytes data, bytes32 salt, uint64 eta);
    event Executed(bytes32 indexed opId, address indexed target, uint256 value, bytes data, bytes32 salt);
    event Cancelled(bytes32 indexed opId);
    event DelayChanged(uint64 oldDelay, uint64 newDelay);
    event Received(address indexed from, uint256 amount);

    error AlreadyInitialized();
    error OnlySelf();
    error InvalidDelay(uint64 delay);
    error InvalidSignature();
    error OpAlreadyExists(bytes32 opId);
    error OpNotQueued(bytes32 opId);
    error OpNotReady(bytes32 opId, uint64 eta);
    error OpExpired(bytes32 opId, uint64 deadline);
    error CallFailed(bytes returnData);

    modifier onlySelf() {
        if (msg.sender != address(this)) revert OnlySelf();
        _;
    }

    constructor(IMLDSA44Verifier mldsaVerifier_) LatchMLDSAKey(mldsaVerifier_) {
        _initialized = true; // lock the implementation; proxies start uninitialized
    }

    receive() external payable {
        emit Received(msg.sender, msg.value);
    }

    /// @notice One-time setup, called by `LatchControllerFactory` in the deploying transaction.
    function initialize(bytes calldata pk, uint64 delay_) external {
        if (_initialized) revert AlreadyInitialized();
        _initialized = true;
        _checkDelay(delay_);
        _delay = delay_;
        _setMLDSAKey(pk);
        emit Initialized(_keyHash, delay_);
    }

    // ------------------------------------------------------------------ views

    /// @notice keccak256("latch.controller.v1")
    function latchKind() external pure returns (bytes32) {
        return TAG_CONTROLLER;
    }

    function delay() external view returns (uint64) {
        return _delay;
    }

    function nonce() external view returns (uint256) {
        return _nonce;
    }

    /// @notice (status, eta). status: 0 unset, 1 queued, 2 done, 3 cancelled. A queued op is executable
    ///         when eta <= block.timestamp < eta + GRACE.
    function getOp(bytes32 opId) external view returns (uint8 status, uint64 eta) {
        Op memory op = _ops[opId];
        return (op.status, op.eta);
    }

    function controllerState() external view returns (uint256 nonce_, uint64 delay_, bytes32 keyHash_) {
        return (_nonce, _delay, _keyHash);
    }

    function hashOp(address target, uint256 value, bytes calldata data, bytes32 salt) public pure returns (bytes32) {
        return keccak256(abi.encode(target, value, keccak256(data), salt));
    }

    /// @notice The digest to sign for `action` on `opId` at the current nonce.
    function opDigest(uint8 action, bytes32 opId) public view returns (bytes32) {
        return keccak256(abi.encode(TAG_CONTROLLER, block.chainid, address(this), _nonce, action, opId));
    }

    // ------------------------------------------------------------------ actions

    /// @notice Queue an op; needs an ML-DSA-44 signature over opDigest(ACTION_QUEUE, opId). Anyone may submit.
    function queue(address target, uint256 value, bytes calldata data, bytes32 salt, bytes calldata sig)
        external
        returns (bytes32 opId)
    {
        opId = hashOp(target, value, data, salt);
        if (_ops[opId].status != STATUS_UNSET) revert OpAlreadyExists(opId);
        if (!_verifyMLDSA(opDigest(ACTION_QUEUE, opId), sig)) revert InvalidSignature();
        unchecked {
            ++_nonce;
        }
        uint64 eta = uint64(block.timestamp) + _delay;
        _ops[opId] = Op(STATUS_QUEUED, eta);
        emit Queued(opId, target, value, data, salt, eta);
    }

    /// @notice Run a queued op once eta <= now < eta + GRACE. Anyone may call. Value comes from this contract.
    function execute(address target, uint256 value, bytes calldata data, bytes32 salt)
        external
        returns (bytes memory result)
    {
        bytes32 opId = hashOp(target, value, data, salt);
        Op memory op = _ops[opId];
        if (op.status != STATUS_QUEUED) revert OpNotQueued(opId);
        if (block.timestamp < op.eta) revert OpNotReady(opId, op.eta);
        if (block.timestamp >= uint256(op.eta) + GRACE) revert OpExpired(opId, op.eta + GRACE);
        _ops[opId].status = STATUS_DONE;
        bool ok;
        (ok, result) = target.call{value: value}(data);
        if (!ok) revert CallFailed(result);
        emit Executed(opId, target, value, data, salt);
    }

    /// @notice Cancel a queued op; needs an ML-DSA-44 signature over opDigest(ACTION_CANCEL, opId).
    function cancel(bytes32 opId, bytes calldata sig) external {
        if (_ops[opId].status != STATUS_QUEUED) revert OpNotQueued(opId);
        if (!_verifyMLDSA(opDigest(ACTION_CANCEL, opId), sig)) revert InvalidSignature();
        unchecked {
            ++_nonce;
        }
        _ops[opId].status = STATUS_CANCELLED;
        emit Cancelled(opId);
    }

    // ------------------------------------------------------------------ self ops (queued on target == this)

    function setDelay(uint64 newDelay) external onlySelf {
        _checkDelay(newDelay);
        emit DelayChanged(_delay, newDelay);
        _delay = newDelay;
    }

    function rotateKey(bytes calldata newPk) external onlySelf {
        _setMLDSAKey(newPk);
    }

    function _checkDelay(uint64 d) internal pure {
        if (d < MIN_DELAY || d > MAX_DELAY) revert InvalidDelay(d);
    }
}
