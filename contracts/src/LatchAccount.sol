// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IMLDSA44Verifier} from "./interfaces/IVerifiers.sol";
import {LatchAccountBase} from "./LatchAccountBase.sol";

/// @title LatchAccount
/// @notice Smart account controlled by one ML-DSA-44 (FIPS 204) key. Anyone may relay a signed `execute`;
///         the relayer pays gas and has no other power. See docs/spec.md.
contract LatchAccount is LatchAccountBase {
    constructor(IMLDSA44Verifier mldsaVerifier_) LatchAccountBase(mldsaVerifier_) {}

    /// @notice One-time setup, called by `LatchAccountFactory` in the deploying transaction.
    function initialize(bytes calldata pk, address guardian_, uint64 recoveryDelay_, uint256 dailyLimit_) external {
        _initBase(guardian_, recoveryDelay_, dailyLimit_);
        _setMLDSAKey(pk);
    }

    /// @notice keccak256("latch.account.v1")
    function latchKind() external pure returns (bytes32) {
        return keccak256("latch.account.v1");
    }

    /// @notice Run `calls` in order, authorised by an ML-DSA-44 signature (context "latch/v1") over the digest
    ///         keccak256(abi.encode(TAG_ACCOUNT, chainid, this, nonce, deadline, keccak256(abi.encode(calls)))).
    function execute(Call[] calldata calls, uint64 deadline, bytes calldata sig) external {
        bytes32 digest = _prepare(calls, deadline);
        if (!_verifyMLDSA(digest, sig)) revert InvalidSignature();
        _run(calls, digest);
    }

    /// @notice ERC-1271: valid when `sig` is an ML-DSA-44 signature over erc1271Digest(hash).
    function isValidSignature(bytes32 hash, bytes calldata sig) external view returns (bytes4) {
        return _verifyMLDSA(erc1271Digest(hash), sig) ? ERC1271_MAGIC : ERC1271_INVALID;
    }

    /// @notice Replace the ML-DSA-44 key. Only through a signed self-call inside `execute`.
    function rotateKey(bytes calldata newPk) external onlySelf {
        _setMLDSAKey(newPk);
    }

    /// @notice Guardian proposes a new key; `executeRecovery` installs it after `recoveryDelay`.
    function initiateRecovery(bytes calldata newPk) external {
        if (newPk.length != PK_LEN) revert InvalidPublicKey();
        _startRecovery(newPk, keccak256(newPk));
    }

    function _applyRecovery(bytes memory blob) internal override {
        _setMLDSAKey(blob);
    }
}
