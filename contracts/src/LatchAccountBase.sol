// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IMLDSA44Verifier} from "./interfaces/IVerifiers.sol";
import {LatchMLDSAKey} from "./LatchMLDSAKey.sol";
import {SSTORE2} from "./utils/SSTORE2.sol";

/// @title LatchAccountBase
/// @notice Shared logic of `LatchAccount` and `LatchHybridAccount`: signed batched execution with a sequential
///         nonce and deadline, ERC-1271, a native-ETH daily spending limit and optional guardian recovery.
/// @dev Accounts are deployed as ERC-1167 proxies by their factories and set up with `initialize` in the same
///      transaction. The implementation itself is locked in its constructor.
///
///      Digest of `execute` (docs/spec.md):
///        keccak256(abi.encode(TAG_ACCOUNT, block.chainid, address(this), nonce, deadline, keccak256(abi.encode(calls))))
///      A key change (rotation or recovery) does not add a field to the digest: signatures made with the old key
///      fail against the new public key, and the nonce has moved on anyway.
abstract contract LatchAccountBase is LatchMLDSAKey {
    struct Call {
        address target;
        uint256 value;
        bytes data;
    }

    bytes32 public constant TAG_ACCOUNT = keccak256("latch.account.v1");
    bytes32 public constant TAG_1271 = keccak256("latch.erc1271.v1");
    uint64 public constant MIN_RECOVERY_DELAY = 1 days;
    uint64 public constant MAX_RECOVERY_DELAY = 90 days;
    /// @notice Wait before a raised daily limit can be applied.
    uint64 public constant LIMIT_RAISE_DELAY = 1 days;
    bytes4 internal constant ERC1271_MAGIC = 0x1626ba7e;
    bytes4 internal constant ERC1271_INVALID = 0xffffffff;

    bool private _initialized;
    uint256 internal _nonce;

    uint256 internal _dailyLimit; // 0 = unlimited
    uint256 internal _spent; // spent on day `_spentDay`
    uint64 internal _spentDay;
    uint64 internal _pendingLimitEta; // 0 = nothing pending
    uint256 internal _pendingLimit;

    address internal _guardian; // 0 = recovery disabled
    uint64 internal _recoveryDelay;
    uint64 internal _recoveryEta; // 0 = nothing pending
    address internal _pendingRecoveryBlob; // SSTORE2 pointer to the proposed key material
    bytes32 internal _pendingRecoveryKeyHash;

    event Received(address indexed from, uint256 amount);
    event Executed(uint256 indexed nonce, bytes32 indexed digest, uint256 calls, uint256 value);
    event DailyLimitChanged(uint256 oldLimit, uint256 newLimit);
    event DailyLimitScheduled(uint256 newLimit, uint64 eta);
    event DailyLimitCancelled(uint256 cancelledLimit);
    event GuardianChanged(address indexed guardian, uint64 recoveryDelay);
    event RecoveryInitiated(address indexed guardian, bytes32 indexed newKeyHash, uint64 eta);
    event RecoveryExecuted(bytes32 indexed newKeyHash);
    event RecoveryCancelled(bytes32 indexed newKeyHash);

    error AlreadyInitialized();
    error OnlySelf();
    error OnlyGuardian();
    error Expired(uint64 deadline);
    error InvalidSignature();
    error CallFailed(uint256 index, bytes returnData);
    error DailyLimitExceeded(uint256 requested, uint256 remaining);
    error NoPendingDailyLimit();
    error DailyLimitNotReady(uint64 eta);
    error InvalidRecoveryDelay(uint64 delay);
    error NoPendingRecovery();
    error RecoveryNotReady(uint64 eta);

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

    // ------------------------------------------------------------------ views

    function nonce() external view returns (uint256) {
        return _nonce;
    }

    function guardian() external view returns (address) {
        return _guardian;
    }

    function recoveryDelay() external view returns (uint64) {
        return _recoveryDelay;
    }

    function dailyLimit() external view returns (uint256) {
        return _dailyLimit;
    }

    /// @notice Native ETH that `execute` may still send today (UTC day); max uint256 when there is no limit.
    function remainingToday() public view returns (uint256) {
        if (_dailyLimit == 0) return type(uint256).max;
        uint256 spent = _spentToday();
        return spent >= _dailyLimit ? 0 : _dailyLimit - spent;
    }

    /// @notice Everything the site needs in one call.
    function accountState()
        external
        view
        returns (
            uint256 nonce_,
            uint256 dailyLimit_,
            uint256 spentToday,
            uint256 pendingLimit,
            uint64 pendingLimitEta,
            address guardian_,
            uint64 recoveryDelay_,
            bytes32 pendingRecoveryKeyHash,
            uint64 recoveryEta
        )
    {
        return (
            _nonce,
            _dailyLimit,
            _spentToday(),
            _pendingLimit,
            _pendingLimitEta,
            _guardian,
            _recoveryDelay,
            _pendingRecoveryKeyHash,
            _recoveryEta
        );
    }

    /// @notice The digest `execute` expects a signature over, at the current nonce.
    function executeDigest(Call[] calldata calls, uint64 deadline) external view returns (bytes32) {
        return _executeDigest(calls, deadline, _nonce);
    }

    /// @notice The digest an ERC-1271 signature must sign for `hash`.
    function erc1271Digest(bytes32 hash) public view returns (bytes32) {
        return keccak256(abi.encode(TAG_1271, block.chainid, address(this), hash));
    }

    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == 0x01ffc9a7 // ERC-165
            || id == 0x1626ba7e // ERC-1271
            || id == 0x150b7a02 // ERC-721 receiver
            || id == 0x4e2312e0; // ERC-1155 receiver
    }

    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return 0x150b7a02;
    }

    function onERC1155Received(address, address, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        return 0xf23a6e61;
    }

    function onERC1155BatchReceived(address, address, uint256[] calldata, uint256[] calldata, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        return 0xbc197c81;
    }

    // ------------------------------------------------------------------ daily limit (self-calls)

    /// @notice Set the native-ETH daily limit (0 = unlimited). Lowering applies at once; raising is scheduled
    ///         for `LIMIT_RAISE_DELAY` and applied with `applyDailyLimit`. Any call replaces a pending raise.
    function setDailyLimit(uint256 newLimit) external onlySelf {
        uint256 cur = _dailyLimit;
        if (_pendingLimitEta != 0) {
            emit DailyLimitCancelled(_pendingLimit);
            _pendingLimitEta = 0;
            _pendingLimit = 0;
        }
        bool raising = cur != 0 && (newLimit == 0 || newLimit > cur);
        if (raising) {
            uint64 eta = uint64(block.timestamp) + LIMIT_RAISE_DELAY;
            _pendingLimit = newLimit;
            _pendingLimitEta = eta;
            emit DailyLimitScheduled(newLimit, eta);
        } else {
            _dailyLimit = newLimit;
            emit DailyLimitChanged(cur, newLimit);
        }
    }

    /// @notice Apply a scheduled limit raise once its eta has passed. Anyone may call.
    function applyDailyLimit() external {
        uint64 eta = _pendingLimitEta;
        if (eta == 0) revert NoPendingDailyLimit();
        if (block.timestamp < eta) revert DailyLimitNotReady(eta);
        uint256 old = _dailyLimit;
        uint256 next = _pendingLimit;
        _dailyLimit = next;
        _pendingLimitEta = 0;
        _pendingLimit = 0;
        emit DailyLimitChanged(old, next);
    }

    /// @notice Drop a scheduled limit raise.
    function cancelDailyLimit() external onlySelf {
        if (_pendingLimitEta == 0) revert NoPendingDailyLimit();
        emit DailyLimitCancelled(_pendingLimit);
        _pendingLimitEta = 0;
        _pendingLimit = 0;
    }

    // ------------------------------------------------------------------ guardian recovery

    /// @notice Set (or with address(0) remove) the guardian and the recovery delay. Clears a pending recovery.
    function setGuardian(address guardian_, uint64 recoveryDelay_) external onlySelf {
        _clearRecovery();
        _setGuardian(guardian_, recoveryDelay_);
    }

    /// @notice Veto a pending recovery (needs a signed self-call).
    function cancelRecovery() external onlySelf {
        if (_recoveryEta == 0) revert NoPendingRecovery();
        _clearRecovery();
    }

    /// @notice Replace the key with the one the guardian proposed, once the recovery delay has passed.
    ///         Anyone may call. Advances the nonce so signatures made before the recovery are dead.
    function executeRecovery() external {
        uint64 eta = _recoveryEta;
        if (eta == 0) revert NoPendingRecovery();
        if (block.timestamp < eta) revert RecoveryNotReady(eta);
        bytes memory blob = SSTORE2.read(_pendingRecoveryBlob);
        bytes32 h = _pendingRecoveryKeyHash;
        _recoveryEta = 0;
        _pendingRecoveryBlob = address(0);
        _pendingRecoveryKeyHash = bytes32(0);
        unchecked {
            ++_nonce;
        }
        _applyRecovery(blob);
        emit RecoveryExecuted(h);
    }

    // ------------------------------------------------------------------ internals

    function _initBase(address guardian_, uint64 recoveryDelay_, uint256 dailyLimit_) internal {
        if (_initialized) revert AlreadyInitialized();
        _initialized = true;
        _setGuardian(guardian_, recoveryDelay_);
        _dailyLimit = dailyLimit_;
        emit DailyLimitChanged(0, dailyLimit_);
    }

    function _setGuardian(address guardian_, uint64 recoveryDelay_) internal {
        if (guardian_ == address(0)) {
            recoveryDelay_ = 0;
        } else if (recoveryDelay_ < MIN_RECOVERY_DELAY || recoveryDelay_ > MAX_RECOVERY_DELAY) {
            revert InvalidRecoveryDelay(recoveryDelay_);
        }
        _guardian = guardian_;
        _recoveryDelay = recoveryDelay_;
        emit GuardianChanged(guardian_, recoveryDelay_);
    }

    function _startRecovery(bytes memory blob, bytes32 newKeyHash) internal {
        address g = _guardian;
        if (msg.sender != g || g == address(0)) revert OnlyGuardian();
        uint64 eta = uint64(block.timestamp) + _recoveryDelay;
        _pendingRecoveryBlob = SSTORE2.write(blob);
        _pendingRecoveryKeyHash = newKeyHash;
        _recoveryEta = eta;
        emit RecoveryInitiated(g, newKeyHash, eta);
    }

    function _clearRecovery() internal virtual {
        if (_recoveryEta != 0) {
            emit RecoveryCancelled(_pendingRecoveryKeyHash);
            _recoveryEta = 0;
            _pendingRecoveryBlob = address(0);
            _pendingRecoveryKeyHash = bytes32(0);
        }
    }

    /// @dev Install the key material stored by `_startRecovery`.
    function _applyRecovery(bytes memory blob) internal virtual;

    function _spentToday() internal view returns (uint256) {
        return _spentDay == uint64(block.timestamp / 1 days) ? _spent : 0;
    }

    function _executeDigest(Call[] calldata calls, uint64 deadline, uint256 n) internal view returns (bytes32) {
        return
            keccak256(abi.encode(TAG_ACCOUNT, block.chainid, address(this), n, deadline, keccak256(abi.encode(calls))));
    }

    /// @dev Checks the deadline and returns the digest for the current nonce.
    function _prepare(Call[] calldata calls, uint64 deadline) internal view returns (bytes32) {
        if (block.timestamp > deadline) revert Expired(deadline);
        return _executeDigest(calls, deadline, _nonce);
    }

    /// @dev Runs after the signature check: bumps the nonce (before any external call), applies the daily limit,
    ///      then runs the calls in order. Any failing call reverts everything.
    function _run(Call[] calldata calls, bytes32 digest) internal {
        uint256 n = _nonce;
        unchecked {
            _nonce = n + 1;
        }
        uint256 total;
        for (uint256 i; i < calls.length; ++i) {
            total += calls[i].value;
        }
        if (total != 0 && _dailyLimit != 0) {
            uint64 today = uint64(block.timestamp / 1 days);
            uint256 spent = _spentDay == today ? _spent : 0;
            uint256 remaining = spent >= _dailyLimit ? 0 : _dailyLimit - spent;
            if (total > remaining) revert DailyLimitExceeded(total, remaining);
            _spent = spent + total;
            _spentDay = today;
        }
        for (uint256 i; i < calls.length; ++i) {
            Call calldata c = calls[i];
            (bool ok, bytes memory ret) = c.target.call{value: c.value}(c.data);
            if (!ok) revert CallFailed(i, ret);
        }
        emit Executed(n, digest, calls.length, total);
    }
}
