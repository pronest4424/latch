// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {LatchTestBase} from "./utils/LatchTestBase.sol";
import {MockMLDSAVerifierFullSig, MockSafe} from "./utils/Mocks.sol";
import {IMLDSA44Verifier} from "../src/interfaces/IVerifiers.sol";
import {LatchSafeGuard} from "../src/LatchSafeGuard.sol";
import {IERC165, IGuard, Operation} from "../src/interfaces/ISafe.sol";

/// @notice LatchSafeGuard logic with a mock verifier, driven through a Safe stand-in that calls the guard in the
///         same order as Safe v1.3 / v1.4. Real ML-DSA-44 signatures: test/E2EV2.t.sol.
contract LatchSafeGuardTest is LatchTestBase {
    MockMLDSAVerifierFullSig mock;
    MockSafe safe;
    LatchSafeGuard guard;
    bytes pk;
    address executor = makeAddr("executor");
    address recipient = makeAddr("recipient");

    event GuardConsumed(bytes32 indexed safeTxHash, uint256 indexed nonce, bytes32 digest);

    function setUp() public {
        mock = new MockMLDSAVerifierFullSig();
        safe = new MockSafe();
        pk = fakePk(42);
        guard = new LatchSafeGuard(IMLDSA44Verifier(address(mock)), address(safe), pk);
        safe.setGuard(address(guard));
        vm.deal(address(safe), 10 ether);
    }

    // ------------------------------------------------------------------ helpers

    function _ownerSigs() internal pure returns (bytes memory) {
        return new bytes(65); // one owner, contents irrelevant to the guard
    }

    function _withCoSig(bytes memory coSig) internal pure returns (bytes memory) {
        return bytes.concat(_ownerSigs(), abi.encode(coSig));
    }

    /// @dev Digest for a plain call at the Safe's current nonce, submitted by `sender`.
    function _digest(address to, uint256 value, bytes memory data, address sender) internal view returns (bytes32) {
        uint256 n = safe.nonce();
        bytes32 h = safe.getTransactionHash(to, value, data, Operation.Call, 0, 0, 0, address(0), address(0), n);
        return guard.digestFor(h, sender, n);
    }

    function _exec(address to, uint256 value, bytes memory data, bytes memory signatures) internal returns (bool) {
        vm.prank(executor);
        return safe.execTransaction(to, value, data, signatures);
    }

    // ------------------------------------------------------------------ setup / interface

    function test_interfaceIds() public view {
        // The id Safe.setGuard checks: type(Guard).interfaceId in safe-contracts v1.3 / v1.4.
        assertEq(guard.GUARD_INTERFACE_ID(), bytes4(0xe6d7a83a));
        assertTrue(guard.supportsInterface(type(IGuard).interfaceId));
        assertTrue(guard.supportsInterface(type(IERC165).interfaceId));
        assertFalse(guard.supportsInterface(bytes4(0x12345678)));
        assertFalse(guard.supportsInterface(bytes4(0xffffffff)));
    }

    function test_constructor_bindsKeyAndSafe() public view {
        assertEq(guard.keyHash(), keccak256(pk));
        assertEq(guard.publicKey(), pk);
        assertEq(guard.safe(), address(safe));
        assertEq(guard.latchKind(), keccak256("latch.safe.guard.v1"));
    }

    function test_constructor_rejectsBadKey() public {
        vm.expectRevert();
        new LatchSafeGuard(IMLDSA44Verifier(address(mock)), address(safe), new bytes(1311));
    }

    // ------------------------------------------------------------------ happy path

    function test_exec_withValidCoSig_movesFunds() public {
        bytes32 digest = _digest(recipient, 1 ether, "", executor);
        uint256 n = safe.nonce();
        bytes32 h = safe.getTransactionHash(recipient, 1 ether, "", Operation.Call, 0, 0, 0, address(0), address(0), n);

        vm.expectEmit(address(guard));
        emit GuardConsumed(h, n, digest);
        assertTrue(_exec(recipient, 1 ether, "", _withCoSig(mock.sign(pk, digest))));

        assertEq(recipient.balance, 1 ether);
        assertEq(safe.nonce(), n + 1);
        assertTrue(guard.isUsed(digest));
    }

    function test_exec_twoTransactionsInARow() public {
        for (uint256 i; i < 2; i++) {
            bytes32 digest = _digest(recipient, 1 ether, "", executor);
            _exec(recipient, 1 ether, "", _withCoSig(mock.sign(pk, digest)));
        }
        assertEq(recipient.balance, 2 ether);
    }

    // ------------------------------------------------------------------ refusals

    function test_exec_withoutCoSig_reverts() public {
        vm.expectRevert(LatchSafeGuard.CoSignatureMissing.selector);
        _exec(recipient, 1 ether, "", _ownerSigs());
        assertEq(recipient.balance, 0);
    }

    function test_exec_malformedSuffix_reverts() public {
        // a 32-byte signature has the wrong length word
        vm.expectRevert(LatchSafeGuard.CoSignatureMissing.selector);
        _exec(recipient, 1 ether, "", bytes.concat(_ownerSigs(), abi.encode(new bytes(32)), new bytes(2432 - 32)));
    }

    function test_exec_badCoSig_reverts() public {
        bytes32 digest = _digest(recipient, 1 ether, "", executor);
        bytes memory sig = mock.sign(pk, digest);
        sig[0] = bytes1(uint8(sig[0]) ^ 1);
        vm.expectRevert(LatchSafeGuard.CoSignatureInvalid.selector);
        _exec(recipient, 1 ether, "", _withCoSig(sig));
    }

    function test_exec_coSigFromOtherKey_reverts() public {
        bytes32 digest = _digest(recipient, 1 ether, "", executor);
        bytes memory sigs = _withCoSig(mock.sign(fakePk(43), digest));
        vm.expectRevert(LatchSafeGuard.CoSignatureInvalid.selector);
        _exec(recipient, 1 ether, "", sigs);
    }

    function test_exec_coSigForOtherTransaction_reverts() public {
        // signed for 1 ether, submitted for 5 ether
        bytes32 digest = _digest(recipient, 1 ether, "", executor);
        bytes memory sigs = _withCoSig(mock.sign(pk, digest));
        vm.expectRevert(LatchSafeGuard.CoSignatureInvalid.selector);
        _exec(recipient, 5 ether, "", sigs);
    }

    function test_exec_coSigBoundToSubmitter() public {
        // signed for another submitter: the executor cannot use it
        bytes32 digest = _digest(recipient, 1 ether, "", makeAddr("someone-else"));
        bytes memory sigs = _withCoSig(mock.sign(pk, digest));
        vm.expectRevert(LatchSafeGuard.CoSignatureInvalid.selector);
        _exec(recipient, 1 ether, "", sigs);
    }

    function test_exec_replayAfterNonceReset_reverts() public {
        bytes32 digest = _digest(recipient, 1 ether, "", executor);
        bytes memory sigs = _withCoSig(mock.sign(pk, digest));
        _exec(recipient, 1 ether, "", sigs);

        // A Safe whose nonce went back (e.g. through a buggy module) must not accept the same co-signature twice.
        safe.setNonce(0);
        vm.expectRevert(abi.encodeWithSelector(LatchSafeGuard.ReplayedDigest.selector, digest));
        _exec(recipient, 1 ether, "", sigs);
        assertEq(recipient.balance, 1 ether);
    }

    function test_removingTheGuard_needsCoSigToo() public {
        // setGuard is itself a Safe transaction, so the guard checks it like any other.
        bytes memory data = abi.encodeWithSelector(MockSafe.setGuard.selector, address(0));
        vm.expectRevert(LatchSafeGuard.CoSignatureMissing.selector);
        _exec(address(safe), 0, data, _ownerSigs());

        bytes32 digest = _digest(address(safe), 0, data, executor);
        _exec(address(safe), 0, data, _withCoSig(mock.sign(pk, digest)));
        assertEq(safe.guard(), address(0));
    }

    function test_onlyTheSafeMayCallTheHooks() public {
        bytes memory sigs = _withCoSig(mock.sign(pk, bytes32(0)));
        vm.expectRevert(abi.encodeWithSelector(LatchSafeGuard.WrongSafe.selector, address(this), address(safe)));
        guard.checkTransaction(
            recipient, 0, "", Operation.Call, 0, 0, 0, address(0), payable(address(0)), sigs, executor
        );
        vm.expectRevert(abi.encodeWithSelector(LatchSafeGuard.WrongSafe.selector, address(this), address(safe)));
        guard.checkAfterExecution(bytes32(0), true);
    }

    function testFuzz_randomCoSigFails(bytes32 raw) public {
        bytes32 digest = _digest(recipient, 1 ether, "", executor);
        vm.assume(raw != bytes32(mock.sign(pk, digest)));
        bytes memory sig = new bytes(2420);
        assembly {
            mstore(add(sig, 0x20), raw)
        }
        vm.expectRevert(LatchSafeGuard.CoSignatureInvalid.selector);
        _exec(recipient, 1 ether, "", _withCoSig(sig));
    }
}
