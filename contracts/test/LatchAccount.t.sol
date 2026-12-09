// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {LatchTestBase} from "./utils/LatchTestBase.sol";
import {MockMLDSAVerifier, MockTarget} from "./utils/Mocks.sol";
import {IMLDSA44Verifier} from "../src/interfaces/IVerifiers.sol";
import {LatchAccount} from "../src/LatchAccount.sol";
import {LatchAccountBase} from "../src/LatchAccountBase.sol";
import {LatchMLDSAKey} from "../src/LatchMLDSAKey.sol";
import {LatchAccountFactory} from "../src/LatchAccountFactory.sol";

/// @dev Re-enters `execute` with the signature it was handed.
contract Reenterer {
    LatchAccount public acct;
    LatchAccountBase.Call[] internal calls;
    uint64 internal deadline;
    bytes internal sig;
    bool public innerOk;
    bytes public innerErr;

    function arm(LatchAccount a, LatchAccountBase.Call[] memory c, uint64 d, bytes memory s) external {
        acct = a;
        delete calls;
        for (uint256 i; i < c.length; i++) {
            calls.push(c[i]);
        }
        deadline = d;
        sig = s;
    }

    function poke() external {
        try acct.execute(calls, deadline, sig) {
            innerOk = true;
        } catch (bytes memory err) {
            innerErr = err;
        }
    }
}

/// @notice LatchAccount logic with a mock verifier (signature = keccak of key/message/context);
///         the real-signature end-to-end flow is in E2E.t.sol.
contract LatchAccountTest is LatchTestBase {
    MockMLDSAVerifier mock;
    LatchAccountFactory factory;
    LatchAccount acct;
    MockTarget target;
    bytes pk;
    address guardian = makeAddr("guardian");
    address relayer = makeAddr("relayer");
    address bob = makeAddr("bob");
    uint64 constant DEADLINE = 2_000_000_000;

    event KeyRotated(bytes32 indexed oldKeyHash, bytes32 indexed newKeyHash);
    event Executed(uint256 indexed nonce, bytes32 indexed digest, uint256 calls, uint256 value);

    function setUp() public {
        vm.warp(1_700_000_000);
        mock = new MockMLDSAVerifier();
        factory = new LatchAccountFactory(IMLDSA44Verifier(address(mock)));
        pk = fakePk(1);
        acct = LatchAccount(payable(factory.create(pk, guardian, 3 days, 0, bytes32(0))));
        target = new MockTarget();
        vm.deal(address(acct), 100 ether);
    }

    function _sign(bytes memory key, LatchAccountBase.Call[] memory calls, uint64 deadline)
        internal
        view
        returns (bytes memory)
    {
        return mock.sign(key, specDigest(address(acct), acct.nonce(), deadline, calls));
    }

    function _exec(LatchAccountBase.Call[] memory calls) internal {
        bytes memory sig = _sign(pk, calls, DEADLINE);
        vm.prank(relayer);
        acct.execute(calls, DEADLINE, sig);
    }

    // ------------------------------------------------------------------ basics

    function test_initialState() public view {
        assertEq(acct.nonce(), 0);
        assertEq(acct.keyHash(), keccak256(pk));
        assertEq(acct.publicKey(), pk);
        assertEq(acct.latchKind(), keccak256("latch.account.v1"));
        assertEq(acct.guardian(), guardian);
        assertEq(acct.recoveryDelay(), 3 days);
        assertEq(acct.dailyLimit(), 0);
        assertEq(acct.remainingToday(), type(uint256).max);
        assertEq(address(acct.mldsaVerifier()), address(mock));
        assertEq(acct.CONTEXT(), bytes("latch/v1"));
    }

    function test_cannotInitializeTwice() public {
        vm.expectRevert(LatchAccountBase.AlreadyInitialized.selector);
        acct.initialize(fakePk(2), address(0), 0, 0);
        // the implementation is locked too
        LatchAccount impl = LatchAccount(payable(factory.implementation()));
        vm.expectRevert(LatchAccountBase.AlreadyInitialized.selector);
        impl.initialize(fakePk(2), address(0), 0, 0);
    }

    function test_rejectsBadPublicKeyLength() public {
        bytes memory bad = new bytes(1311);
        vm.expectRevert(LatchMLDSAKey.InvalidPublicKey.selector);
        factory.create(bad, address(0), 0, 0, bytes32(0));
    }

    function test_receiveEth() public {
        vm.deal(bob, 1 ether);
        vm.prank(bob);
        (bool ok,) = address(acct).call{value: 1 ether}("");
        assertTrue(ok);
        assertEq(address(acct).balance, 101 ether);
    }

    function test_executeDigestMatchesSpec() public view {
        LatchAccountBase.Call[] memory calls =
            two(bob, 1 ether, "", address(target), 0, abi.encodeCall(MockTarget.store, (7)));
        assertEq(acct.executeDigest(calls, DEADLINE), specDigest(address(acct), 0, DEADLINE, calls));
    }

    // ------------------------------------------------------------------ execute

    function test_execute_happyPath() public {
        LatchAccountBase.Call[] memory calls =
            two(bob, 1 ether, "", address(target), 0.5 ether, abi.encodeCall(MockTarget.store, (42)));
        bytes32 digest = specDigest(address(acct), 0, DEADLINE, calls);
        bytes memory sig = mock.sign(pk, digest);
        vm.expectEmit(address(acct));
        emit Executed(0, digest, 2, 1.5 ether);
        vm.prank(relayer);
        acct.execute(calls, DEADLINE, sig);
        assertEq(acct.nonce(), 1);
        assertEq(bob.balance, 1 ether);
        assertEq(target.stored(), 42);
        assertEq(target.lastCaller(), address(acct));
        assertEq(target.received(), 0.5 ether);
        assertEq(relayer.balance, 0);
    }

    function test_execute_replayFails() public {
        LatchAccountBase.Call[] memory calls = one(bob, 1 ether, "");
        bytes memory sig = _sign(pk, calls, DEADLINE);
        acct.execute(calls, DEADLINE, sig);
        vm.expectRevert(LatchAccountBase.InvalidSignature.selector);
        acct.execute(calls, DEADLINE, sig);
        assertEq(bob.balance, 1 ether);
    }

    function test_execute_deadline() public {
        LatchAccountBase.Call[] memory calls = one(bob, 1, "");
        uint64 dl = uint64(block.timestamp + 60);
        bytes memory sig = _sign(pk, calls, dl);
        vm.warp(dl + 1);
        vm.expectRevert(abi.encodeWithSelector(LatchAccountBase.Expired.selector, dl));
        acct.execute(calls, dl, sig);
        vm.warp(dl); // the deadline second itself is still valid
        acct.execute(calls, dl, sig);
        assertEq(acct.nonce(), 1);
    }

    function test_execute_relayerCannotAlterAnything() public {
        LatchAccountBase.Call[] memory calls = one(address(target), 1 ether, abi.encodeCall(MockTarget.store, (1)));
        bytes memory sig = _sign(pk, calls, DEADLINE);

        LatchAccountBase.Call[] memory c2 = one(bob, 1 ether, abi.encodeCall(MockTarget.store, (1)));
        vm.expectRevert(LatchAccountBase.InvalidSignature.selector);
        acct.execute(c2, DEADLINE, sig);

        c2 = one(address(target), 2 ether, abi.encodeCall(MockTarget.store, (1)));
        vm.expectRevert(LatchAccountBase.InvalidSignature.selector);
        acct.execute(c2, DEADLINE, sig);

        c2 = one(address(target), 1 ether, abi.encodeCall(MockTarget.store, (2)));
        vm.expectRevert(LatchAccountBase.InvalidSignature.selector);
        acct.execute(c2, DEADLINE, sig);

        c2 = two(address(target), 1 ether, abi.encodeCall(MockTarget.store, (1)), bob, 0, "");
        vm.expectRevert(LatchAccountBase.InvalidSignature.selector);
        acct.execute(c2, DEADLINE, sig);

        vm.expectRevert(LatchAccountBase.InvalidSignature.selector);
        acct.execute(calls, DEADLINE + 1, sig);

        acct.execute(calls, DEADLINE, sig);
        assertEq(target.stored(), 1);
    }

    function test_execute_boundToChain() public {
        LatchAccountBase.Call[] memory calls = one(bob, 1, "");
        bytes memory sig = _sign(pk, calls, DEADLINE);
        vm.chainId(4663);
        vm.expectRevert(LatchAccountBase.InvalidSignature.selector);
        acct.execute(calls, DEADLINE, sig);
    }

    function test_execute_boundToAccount() public {
        // same key, another account (different salt): a signature for one does not work on the other
        LatchAccount other = LatchAccount(payable(factory.create(pk, guardian, 3 days, 0, bytes32(uint256(1)))));
        vm.deal(address(other), 1 ether);
        assertTrue(address(other) != address(acct));
        LatchAccountBase.Call[] memory calls = one(bob, 1, "");
        bytes memory sig = _sign(pk, calls, DEADLINE);
        vm.expectRevert(LatchAccountBase.InvalidSignature.selector);
        other.execute(calls, DEADLINE, sig);
        acct.execute(calls, DEADLINE, sig);
    }

    function test_execute_wrongKey() public {
        LatchAccountBase.Call[] memory calls = one(bob, 1, "");
        bytes memory sig = _sign(fakePk(99), calls, DEADLINE);
        vm.expectRevert(LatchAccountBase.InvalidSignature.selector);
        acct.execute(calls, DEADLINE, sig);
    }

    function test_execute_failingCallRevertsAll() public {
        LatchAccountBase.Call[] memory calls =
            two(bob, 1 ether, "", address(target), 0, abi.encodeCall(MockTarget.fail, ()));
        bytes memory sig = _sign(pk, calls, DEADLINE);
        vm.expectRevert(
            abi.encodeWithSelector(
                LatchAccountBase.CallFailed.selector, 1, abi.encodeWithSignature("Error(string)", "nope")
            )
        );
        acct.execute(calls, DEADLINE, sig);
        assertEq(bob.balance, 0);
        assertEq(acct.nonce(), 0);
    }

    function test_execute_nonceBumpedBeforeCalls() public {
        Reenterer r = new Reenterer();
        LatchAccountBase.Call[] memory calls = one(address(r), 0, abi.encodeCall(Reenterer.poke, ()));
        bytes memory sig = _sign(pk, calls, DEADLINE);
        r.arm(acct, calls, DEADLINE, sig);
        acct.execute(calls, DEADLINE, sig);
        assertFalse(r.innerOk());
        assertEq(r.innerErr(), abi.encodeWithSelector(LatchAccountBase.InvalidSignature.selector));
        assertEq(acct.nonce(), 1);
    }

    // ------------------------------------------------------------------ rotation / self-calls

    function test_rotateKey_onlySelf() public {
        vm.expectRevert(LatchAccountBase.OnlySelf.selector);
        acct.rotateKey(fakePk(2));
        vm.prank(guardian);
        vm.expectRevert(LatchAccountBase.OnlySelf.selector);
        acct.rotateKey(fakePk(2));
    }

    function test_rotateKey_viaExecute() public {
        bytes memory pk2 = fakePk(2);
        vm.expectEmit(address(acct));
        emit KeyRotated(keccak256(pk), keccak256(pk2));
        _exec(one(address(acct), 0, abi.encodeCall(LatchAccount.rotateKey, (pk2))));
        assertEq(acct.keyHash(), keccak256(pk2));
        assertEq(acct.publicKey(), pk2);
        // the old key no longer works, the new one does
        LatchAccountBase.Call[] memory calls = one(bob, 1, "");
        bytes memory oldSig = _sign(pk, calls, DEADLINE);
        vm.expectRevert(LatchAccountBase.InvalidSignature.selector);
        acct.execute(calls, DEADLINE, oldSig);
        acct.execute(calls, DEADLINE, _sign(pk2, calls, DEADLINE));
        assertEq(bob.balance, 1);
    }

    function test_selfCallsRequireSelf() public {
        vm.expectRevert(LatchAccountBase.OnlySelf.selector);
        acct.setDailyLimit(1);
        vm.expectRevert(LatchAccountBase.OnlySelf.selector);
        acct.setGuardian(address(0), 0);
        vm.expectRevert(LatchAccountBase.OnlySelf.selector);
        acct.cancelRecovery();
        vm.expectRevert(LatchAccountBase.OnlySelf.selector);
        acct.cancelDailyLimit();
    }

    // ------------------------------------------------------------------ ERC-1271

    function test_erc1271() public view {
        bytes32 h = keccak256("message");
        bytes32 d = keccak256(abi.encode(keccak256("latch.erc1271.v1"), block.chainid, address(acct), h));
        assertEq(acct.erc1271Digest(h), d);
        assertEq(acct.isValidSignature(h, mock.sign(pk, d)), bytes4(0x1626ba7e));
        assertEq(acct.isValidSignature(keccak256("other"), mock.sign(pk, d)), bytes4(0xffffffff));
        assertEq(acct.isValidSignature(h, mock.sign(fakePk(5), d)), bytes4(0xffffffff));
        // the raw hash (without the 1271 domain) is not accepted
        assertEq(acct.isValidSignature(h, mock.sign(pk, h)), bytes4(0xffffffff));
    }

    // ------------------------------------------------------------------ daily limit

    function test_dailyLimit_enforcedAndResetsDaily() public {
        _exec(one(address(acct), 0, abi.encodeCall(LatchAccountBase.setDailyLimit, (5 ether))));
        assertEq(acct.dailyLimit(), 5 ether);
        _exec(one(bob, 3 ether, ""));
        assertEq(acct.remainingToday(), 2 ether);
        LatchAccountBase.Call[] memory calls = two(bob, 1 ether, "", bob, 1.5 ether, "");
        bytes memory sig = _sign(pk, calls, DEADLINE);
        vm.expectRevert(abi.encodeWithSelector(LatchAccountBase.DailyLimitExceeded.selector, 2.5 ether, 2 ether));
        acct.execute(calls, DEADLINE, sig);
        // calls without value are not limited
        _exec(one(address(target), 0, abi.encodeCall(MockTarget.store, (3))));
        // next UTC day
        vm.warp((block.timestamp / 1 days + 1) * 1 days);
        assertEq(acct.remainingToday(), 5 ether);
        _exec(two(bob, 1 ether, "", bob, 1.5 ether, ""));
        (, uint256 limit, uint256 spent,,,,,,) = acct.accountState();
        assertEq(limit, 5 ether);
        assertEq(spent, 2.5 ether);
    }

    function test_dailyLimit_raiseIsDelayed() public {
        _exec(one(address(acct), 0, abi.encodeCall(LatchAccountBase.setDailyLimit, (1 ether))));
        _exec(one(address(acct), 0, abi.encodeCall(LatchAccountBase.setDailyLimit, (10 ether))));
        assertEq(acct.dailyLimit(), 1 ether);
        (,,, uint256 pending, uint64 eta,,,,) = acct.accountState();
        assertEq(pending, 10 ether);
        assertEq(eta, block.timestamp + 1 days);
        vm.expectRevert(abi.encodeWithSelector(LatchAccountBase.DailyLimitNotReady.selector, eta));
        acct.applyDailyLimit();
        vm.warp(eta);
        vm.prank(bob); // anyone
        acct.applyDailyLimit();
        assertEq(acct.dailyLimit(), 10 ether);
        vm.expectRevert(LatchAccountBase.NoPendingDailyLimit.selector);
        acct.applyDailyLimit();
    }

    function test_dailyLimit_unlimitedIsARaise_andCancel() public {
        _exec(one(address(acct), 0, abi.encodeCall(LatchAccountBase.setDailyLimit, (1 ether))));
        _exec(one(address(acct), 0, abi.encodeCall(LatchAccountBase.setDailyLimit, (0))));
        assertEq(acct.dailyLimit(), 1 ether);
        _exec(one(address(acct), 0, abi.encodeCall(LatchAccountBase.cancelDailyLimit, ())));
        (,,, uint256 pending, uint64 eta,,,,) = acct.accountState();
        assertEq(pending, 0);
        assertEq(eta, 0);
        vm.warp(block.timestamp + 2 days);
        vm.expectRevert(LatchAccountBase.NoPendingDailyLimit.selector);
        acct.applyDailyLimit();
    }

    function test_dailyLimit_lowerIsImmediate() public {
        _exec(one(address(acct), 0, abi.encodeCall(LatchAccountBase.setDailyLimit, (5 ether))));
        _exec(one(bob, 4 ether, ""));
        _exec(one(address(acct), 0, abi.encodeCall(LatchAccountBase.setDailyLimit, (3 ether))));
        assertEq(acct.dailyLimit(), 3 ether);
        assertEq(acct.remainingToday(), 0);
        LatchAccountBase.Call[] memory calls = one(bob, 1, "");
        bytes memory sig = _sign(pk, calls, DEADLINE);
        vm.expectRevert(abi.encodeWithSelector(LatchAccountBase.DailyLimitExceeded.selector, 1, 0));
        acct.execute(calls, DEADLINE, sig);
    }

    function test_dailyLimit_fromFactory() public {
        LatchAccount limited = LatchAccount(payable(factory.create(pk, address(0), 0, 1 ether, bytes32(uint256(7)))));
        assertEq(limited.dailyLimit(), 1 ether);
    }

    // ------------------------------------------------------------------ guardian recovery

    function test_recovery_fullFlow() public {
        bytes memory pk2 = fakePk(2);
        vm.expectRevert(LatchAccountBase.OnlyGuardian.selector);
        acct.initiateRecovery(pk2);

        vm.prank(guardian);
        acct.initiateRecovery(pk2);
        (,,,,,,, bytes32 pendingHash, uint64 eta) = acct.accountState();
        assertEq(pendingHash, keccak256(pk2));
        assertEq(eta, block.timestamp + 3 days);

        vm.expectRevert(abi.encodeWithSelector(LatchAccountBase.RecoveryNotReady.selector, eta));
        acct.executeRecovery();
        vm.warp(eta);
        vm.prank(bob); // anyone may finish it
        acct.executeRecovery();
        assertEq(acct.keyHash(), keccak256(pk2));
        assertEq(acct.nonce(), 1, "recovery advances the nonce");
        (,,,,,,, pendingHash, eta) = acct.accountState();
        assertEq(pendingHash, bytes32(0));
        assertEq(eta, 0);

        // old key is dead, new key works
        LatchAccountBase.Call[] memory calls = one(bob, 1, "");
        bytes memory oldSig = _sign(pk, calls, DEADLINE);
        vm.expectRevert(LatchAccountBase.InvalidSignature.selector);
        acct.execute(calls, DEADLINE, oldSig);
        acct.execute(calls, DEADLINE, _sign(pk2, calls, DEADLINE));
    }

    function test_recovery_vetoedBySignedSelfCall() public {
        vm.prank(guardian);
        acct.initiateRecovery(fakePk(2));
        _exec(one(address(acct), 0, abi.encodeCall(LatchAccountBase.cancelRecovery, ())));
        vm.warp(block.timestamp + 4 days);
        vm.expectRevert(LatchAccountBase.NoPendingRecovery.selector);
        acct.executeRecovery();
        assertEq(acct.keyHash(), keccak256(pk));
    }

    function test_recovery_setGuardianClearsPending() public {
        vm.prank(guardian);
        acct.initiateRecovery(fakePk(2));
        address g2 = makeAddr("g2");
        _exec(one(address(acct), 0, abi.encodeCall(LatchAccountBase.setGuardian, (g2, 7 days))));
        assertEq(acct.guardian(), g2);
        assertEq(acct.recoveryDelay(), 7 days);
        vm.warp(block.timestamp + 10 days);
        vm.expectRevert(LatchAccountBase.NoPendingRecovery.selector);
        acct.executeRecovery();
        vm.prank(guardian);
        vm.expectRevert(LatchAccountBase.OnlyGuardian.selector);
        acct.initiateRecovery(fakePk(3));
    }

    function test_recovery_disabledWithoutGuardian() public {
        _exec(one(address(acct), 0, abi.encodeCall(LatchAccountBase.setGuardian, (address(0), 5 days))));
        assertEq(acct.recoveryDelay(), 0);
        vm.prank(address(0));
        vm.expectRevert(LatchAccountBase.OnlyGuardian.selector);
        acct.initiateRecovery(fakePk(2));
    }

    function test_recovery_delayBounds() public {
        vm.expectRevert(abi.encodeWithSelector(LatchAccountBase.InvalidRecoveryDelay.selector, uint64(1 days - 1)));
        factory.create(pk, guardian, 1 days - 1, 0, bytes32(uint256(9)));
        vm.expectRevert(abi.encodeWithSelector(LatchAccountBase.InvalidRecoveryDelay.selector, uint64(90 days + 1)));
        factory.create(pk, guardian, 90 days + 1, 0, bytes32(uint256(9)));
        factory.create(pk, guardian, 90 days, 0, bytes32(uint256(9)));
        factory.create(pk, guardian, 1 days, 0, bytes32(uint256(9)));
    }

    function test_recovery_badKeyLength() public {
        vm.prank(guardian);
        vm.expectRevert(LatchMLDSAKey.InvalidPublicKey.selector);
        acct.initiateRecovery(new bytes(32));
    }
}
