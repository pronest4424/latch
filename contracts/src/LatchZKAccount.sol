// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IMLDSA44Verifier} from "./interfaces/IVerifiers.sol";
import {IMLDSAProofVerifier} from "./interfaces/IProofVerifiers.sol";
import {LatchAccountBase} from "./LatchAccountBase.sol";

/// @title LatchZKAccount
/// @notice `LatchAccount` with a second, cheaper way to authorise the same operation: instead of the ML-DSA-44
///         signature, a zero-knowledge proof that the signature verified (`executeWithProof`, about 10x less gas).
///
///         - `execute` is exactly `LatchAccount.execute`: an ML-DSA-44 signature checked on-chain. It always works,
///           so the account never depends on a prover being up.
///         - `executeWithProof` signs the same digest (same nonce, same deadline rules); only the evidence differs.
///           It works only while proofs are enabled.
///         - Proofs add trust in SP1 and its Groth16 setup (see `LatchMLDSAProofVerifier`). The owner turns them on
///           or off with a signed self-call; the guardian can only turn them off (`disableProofs`), so a reported
///           SP1 flaw can be answered without the owner's key, and the guardian gains no way to move funds.
contract LatchZKAccount is LatchAccountBase {
    /// @notice ML-DSA-44 signature length (FIPS 204, Table 2): how `isValidSignature` tells a signature from a proof.
    uint256 public constant MLDSA_SIG_LENGTH = 2420;

    /// @notice The verifier of ML-DSA-44 proofs, fixed for every account of this implementation.
    IMLDSAProofVerifier public immutable proofVerifier;

    bool internal _proofsEnabled;

    event ProofsEnabledChanged(bool enabled, address indexed by);

    error ProofsDisabled();
    error OnlySelfOrGuardian();

    constructor(IMLDSA44Verifier mldsaVerifier_, IMLDSAProofVerifier proofVerifier_) LatchAccountBase(mldsaVerifier_) {
        proofVerifier = proofVerifier_;
    }

    /// @notice One-time setup, called by `LatchZKAccountFactory` in the deploying transaction.
    function initialize(
        bytes calldata pk,
        address guardian_,
        uint64 recoveryDelay_,
        uint256 dailyLimit_,
        bool proofsEnabled_
    ) external {
        _initBase(guardian_, recoveryDelay_, dailyLimit_);
        _setMLDSAKey(pk);
        _proofsEnabled = proofsEnabled_;
        emit ProofsEnabledChanged(proofsEnabled_, msg.sender);
    }

    /// @notice keccak256("latch.zkaccount.v1")
    function latchKind() external pure returns (bytes32) {
        return keccak256("latch.zkaccount.v1");
    }

    function proofsEnabled() external view returns (bool) {
        return _proofsEnabled;
    }

    /// @notice Run `calls`, authorised by an ML-DSA-44 signature (context "latch/v1") over
    ///         keccak256(abi.encode(TAG_ACCOUNT, chainid, this, nonce, deadline, keccak256(abi.encode(calls)))).
    function execute(Call[] calldata calls, uint64 deadline, bytes calldata sig) external {
        bytes32 digest = _prepare(calls, deadline);
        if (!_verifyMLDSA(digest, sig)) revert InvalidSignature();
        _run(calls, digest);
    }

    /// @notice Same as `execute`, authorised by a proof that an ML-DSA-44 signature over the same digest by the
    ///         account's key verified. Reverts with `ProofsDisabled` while proofs are off.
    function executeWithProof(Call[] calldata calls, uint64 deadline, bytes calldata proof) external {
        if (!_proofsEnabled) revert ProofsDisabled();
        bytes32 digest = _prepare(calls, deadline);
        if (!proofVerifier.verifyProof(_keyHash, digest, proof)) revert InvalidSignature();
        _run(calls, digest);
    }

    /// @notice ERC-1271 over erc1271Digest(hash). A `sig` of exactly 2,420 bytes is checked as an ML-DSA-44
    ///         signature; anything else as a proof, and only while proofs are enabled. Several different `sig` byte
    ///         strings can be valid for one hash (a signature and proofs of it), so consumers must not deduplicate by
    ///         `keccak256(sig)`. A caller that forwards too little gas gets 0xffffffff for a valid proof.
    function isValidSignature(bytes32 hash, bytes calldata sig) external view returns (bytes4) {
        bytes32 digest = erc1271Digest(hash);
        bool ok;
        if (sig.length == MLDSA_SIG_LENGTH) {
            ok = _verifyMLDSA(digest, sig);
        } else if (_proofsEnabled) {
            ok = proofVerifier.verifyProof(_keyHash, digest, sig);
        }
        return ok ? ERC1271_MAGIC : ERC1271_INVALID;
    }

    /// @notice Turn the proof path on or off. Only through a signed self-call.
    function setProofsEnabled(bool enabled) external onlySelf {
        _proofsEnabled = enabled;
        emit ProofsEnabledChanged(enabled, msg.sender);
    }

    /// @notice Turn the proof path off. The guardian may call this too; turning it back on needs the owner.
    function disableProofs() external {
        address g = _guardian;
        if (msg.sender != address(this) && (msg.sender != g || g == address(0))) revert OnlySelfOrGuardian();
        _proofsEnabled = false;
        emit ProofsEnabledChanged(false, msg.sender);
    }

    /// @notice Replace the ML-DSA-44 key. Only through a signed self-call. Proofs made for the old key stop
    ///         matching at once, because the proof is bound to keccak256 of the key.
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
