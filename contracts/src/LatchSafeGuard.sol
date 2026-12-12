// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IMLDSA44Verifier} from "./interfaces/IVerifiers.sol";
import {LatchMLDSAKey} from "./LatchMLDSAKey.sol";
import {IERC165, IGuard, ISafe, Operation} from "./interfaces/ISafe.sol";

/// @title LatchSafeGuard
/// @notice Safe (Gnosis Safe v1.3 / v1.4) transaction guard that requires an ML-DSA-44 co-signature next to the
///         owners' ECDSA signatures. Install it with `setGuard(guard)` on the Safe. From then on every
///         `execTransaction` needs both the usual owner threshold and one valid ML-DSA-44 signature, so an attacker
///         who recovers the owners' ECDSA keys still cannot move anything without the ML-DSA key.
///
///         The key is fixed at construction. To rotate it, deploy a new guard and switch to it with a Safe
///         transaction (which the current guard co-signs).
///
///         WARNING: a guard can freeze a Safe. Removing or replacing the guard is itself a Safe transaction that
///         this guard checks, so if the ML-DSA key is lost, nothing can be executed any more. Keep a backup of the
///         keyfile and try the full flow on testnet first. Not audited.
///
/// @dev Digest the ML-DSA key signs:
///        inner  = keccak256(abi.encode(safeTxHash, msgSender))
///        digest = keccak256(abi.encode(TAG_SAFE_GUARD, block.chainid, address(this), safe, safeNonce, inner))
///      `safeTxHash` is the Safe's own EIP-712 transaction hash for nonce `safeNonce`; `msgSender` is the account
///      that calls `execTransaction` (so a co-signed transaction cannot be front-run by a different submitter).
///      Chain, guard and Safe are all bound, and each digest is accepted once.
///
///      The co-signature rides at the end of the Safe's `signatures` argument:
///          signatures = ownerSignatures || abi.encode(mldsaSig)
///      i.e. ownerSignatures || 0x20 || 2420 || sig (2420 bytes) || 12 zero bytes of padding. The Safe's own
///      signature check only reads the first `threshold * 65` bytes (plus the dynamic parts of contract signatures
///      it is pointed at), so the trailing block does not disturb it.
contract LatchSafeGuard is LatchMLDSAKey, IGuard {
    bytes32 public constant TAG_SAFE_GUARD = keccak256("latch.safe.guard.v1");
    /// @notice ERC-165 id of the Safe Guard interface (0xe6d7a83a); `Safe.setGuard` requires it.
    bytes4 public constant GUARD_INTERFACE_ID = type(IGuard).interfaceId;

    uint256 internal constant SIG_LEN = 2420;
    uint256 internal constant SIG_PADDED = 2432; // SIG_LEN rounded up to 32 bytes
    uint256 internal constant SUFFIX_LEN = 64 + SIG_PADDED; // offset word + length word + padded signature

    /// @notice The Safe this guard is bound to.
    address public immutable safe;

    mapping(bytes32 => bool) private _usedDigests;

    event GuardConsumed(bytes32 indexed safeTxHash, uint256 indexed nonce, bytes32 digest);

    error CoSignatureMissing();
    error CoSignatureInvalid();
    error ReplayedDigest(bytes32 digest);
    error WrongSafe(address caller, address expectedSafe);
    error SafeHashFailed();

    constructor(IMLDSA44Verifier mldsaVerifier_, address safe_, bytes memory mldsaPk) LatchMLDSAKey(mldsaVerifier_) {
        safe = safe_;
        _setMLDSAKey(mldsaPk);
    }

    /// @notice keccak256("latch.safe.guard.v1"), read by the Authority Inspector.
    function latchKind() external pure returns (bytes32) {
        return TAG_SAFE_GUARD;
    }

    /// @notice ERC-165: the Safe Guard interface and ERC-165 itself.
    function supportsInterface(bytes4 interfaceId) external pure override returns (bool) {
        return interfaceId == GUARD_INTERFACE_ID || interfaceId == type(IERC165).interfaceId;
    }

    /// @notice The digest the ML-DSA key must sign for a Safe transaction.
    /// @param safeTxHash `Safe.getTransactionHash(...)` for the transaction at `safeNonce`.
    /// @param msgSender The account that will call `execTransaction`.
    /// @param safeNonce The Safe nonce the transaction uses (the Safe's `nonce()` before execution).
    function digestFor(bytes32 safeTxHash, address msgSender, uint256 safeNonce) public view returns (bytes32) {
        bytes32 inner = keccak256(abi.encode(safeTxHash, msgSender));
        return keccak256(abi.encode(TAG_SAFE_GUARD, block.chainid, address(this), safe, safeNonce, inner));
    }

    /// @notice Whether a digest has already been accepted.
    function isUsed(bytes32 digest) external view returns (bool) {
        return _usedDigests[digest];
    }

    /// @notice Called by the Safe right before the inner call. Reverting aborts the Safe transaction.
    /// @dev The first nine arguments are only used through `_safeTxHash`, which reads them from calldata. The two
    ///      `bytes` arguments are `memory` (one stack slot each instead of two) so the function compiles without
    ///      via-IR, as Safe's own example guards do.
    function checkTransaction(
        address,
        uint256,
        bytes memory,
        Operation,
        uint256,
        uint256,
        uint256,
        address,
        address payable,
        bytes memory signatures,
        address msgSender
    ) external override {
        if (msg.sender != safe) revert WrongSafe(msg.sender, safe);

        // execTransaction increments the nonce before it calls the guard, so the transaction used nonce - 1.
        uint256 usedNonce = ISafe(safe).nonce() - 1;
        bytes32 safeTxHash = _safeTxHash(usedNonce);

        bytes memory coSig = _extractCoSignature(signatures);
        if (coSig.length == 0) revert CoSignatureMissing();

        bytes32 digest = digestFor(safeTxHash, msgSender, usedNonce);
        if (_usedDigests[digest]) revert ReplayedDigest(digest);
        if (!_verifyMLDSA(digest, coSig)) revert CoSignatureInvalid();
        _usedDigests[digest] = true;

        emit GuardConsumed(safeTxHash, usedNonce, digest);
    }

    /// @notice Called by the Safe after the inner call. Nothing to check.
    function checkAfterExecution(bytes32, bool) external view override {
        if (msg.sender != safe) revert WrongSafe(msg.sender, safe);
    }

    /// @dev Ask the Safe for the hash of the transaction it is executing. The first nine arguments of
    ///      `checkTransaction` are, word for word, the first nine of `getTransactionHash`; word ten (the offset of
    ///      `signatures`) is replaced with the nonce. The head keeps its length, so the offset of `data` still points
    ///      at the same tail and nothing has to be re-encoded. (Passing the nine values one by one does not compile
    ///      without via-IR: stack too deep.)
    function _safeTxHash(uint256 usedNonce) private view returns (bytes32) {
        (bool ok, bytes memory ret) = safe.staticcall(
            bytes.concat(ISafe.getTransactionHash.selector, msg.data[4:292], bytes32(usedNonce), msg.data[324:])
        );
        if (!ok || ret.length != 32) revert SafeHashFailed();
        return abi.decode(ret, (bytes32));
    }

    /// @dev Read `abi.encode(mldsaSig)` from the end of `signatures`. Returns empty bytes when the tail is not a
    ///      well-formed 2,420-byte block (offset word 0x20, length word 2420).
    function _extractCoSignature(bytes memory signatures) private pure returns (bytes memory sig) {
        uint256 len = signatures.length;
        if (len < SUFFIX_LEN) return "";
        uint256 start = len - SUFFIX_LEN;
        uint256 offsetWord;
        uint256 lenWord;
        uint256 src;
        assembly ("memory-safe") {
            src := add(add(signatures, 0x20), start)
            offsetWord := mload(src)
            lenWord := mload(add(src, 0x20))
        }
        if (offsetWord != 0x20 || lenWord != SIG_LEN) return "";
        sig = new bytes(SIG_LEN);
        assembly ("memory-safe") {
            let from := add(src, 0x40)
            let to := add(sig, 0x20)
            for { let i := 0 } lt(i, 2400) { i := add(i, 0x20) } { mstore(add(to, i), mload(add(from, i))) }
            // last 20 bytes of the signature; clear the 12 padding bytes after them
            mstore(add(to, 2400), and(mload(add(from, 2400)), not(sub(shl(96, 1), 1))))
        }
    }
}
