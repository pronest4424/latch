// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {LatchTestBase} from "./utils/LatchTestBase.sol";
import {MockMLDSAVerifier, MockPausable, MockUnpausable, MockOwnable} from "./utils/Mocks.sol";
import {IMLDSA44Verifier} from "../src/interfaces/IVerifiers.sol";
import {LatchController} from "../src/LatchController.sol";
import {LatchControllerV2} from "../src/LatchControllerV2.sol";
import {LatchControllerV2Factory} from "../src/LatchControllerV2Factory.sol";

/// @notice LatchControllerV2: v1 behaviour kept, cold key management, break-glass pause. Mock verifier; real
///         ML-DSA-44 signatures in test/E2EV2.t.sol.
contract LatchControllerV2Test is LatchTestBase {
    MockMLDSAVerifier mock;
    LatchControllerV2Factory factory;
    LatchControllerV2 ctl;
    MockPausable target;
    bytes hotPk;
    bytes coldPk;
    address anyone = makeAddr("anyone");

    event ColdKeySet(bytes32 indexed oldColdKeyHash, bytes32 indexed newColdKeyHash);
    event BreakGlassPauseExecuted(address indexed target, uint256 indexed breakGlassNonce, bytes32 digest);

    function setUp() public {
        vm.warp(1_700_000_000);
        mock = new MockMLDSAVerifier();
        factory = new LatchControllerV2Factory(IMLDSA44Verifier(address(mock)));
        hotPk = fakePk(1);
        coldPk = fakePk(99);
        ctl = LatchControllerV2(payable(factory.create(hotPk, 1 days, bytes32(0))));
        target = new MockPausable(address(ctl));
    }

    function _opDigest(uint256 nonce, uint8 action, bytes32 opId) internal view returns (bytes32) {
        return keccak256(abi.encode(keccak256("latch.controller.v1"), block.chainid, address(ctl), nonce, action, opId));
    }

    function _bgDigest(uint256 bgNonce, address t) internal view returns (bytes32) {
        return
            keccak256(abi.encode(keccak256("latch.controller.v1"), block.chainid, address(ctl), bgNonce, uint8(3), t));
    }

    /// @dev Queue a self-call signed by the hot key, wait out the delay, execute it.
    function _selfOp(bytes memory data, bytes32 salt) internal {
        bytes32 id = ctl.hashOp(address(ctl), 0, data, salt);
        ctl.queue(address(ctl), 0, data, salt, mock.sign(hotPk, _opDigest(ctl.nonce(), 1, id)));
        vm.warp(block.timestamp + ctl.delay());
        ctl.execute(address(ctl), 0, data, salt);
    }

    function _installColdKey(bytes memory newColdPk) internal {
        _selfOp(abi.encodeWithSelector(LatchControllerV2.setColdKey.selector, newColdPk), keccak256(newColdPk));
    }

    /// @dev Queue setColdKey and wait, but leave the execute to the caller (so it can expect events).
    function _queueColdKey(bytes memory newColdPk) internal returns (bytes memory data, bytes32 salt) {
        data = abi.encodeWithSelector(LatchControllerV2.setColdKey.selector, newColdPk);
        salt = keccak256(newColdPk);
        bytes32 id = ctl.hashOp(address(ctl), 0, data, salt);
        ctl.queue(address(ctl), 0, data, salt, mock.sign(hotPk, _opDigest(ctl.nonce(), 1, id)));
        vm.warp(block.timestamp + ctl.delay());
    }

    // ------------------------------------------------------------------ v1 surface unchanged

    function test_v1Surface() public view {
        assertEq(ctl.latchKind(), keccak256("latch.controller.v1"));
        assertEq(ctl.keyHash(), keccak256(hotPk));
        assertEq(ctl.delay(), 1 days);
        assertEq(ctl.nonce(), 0);
        assertEq(ctl.PAUSE_SELECTOR(), bytes4(keccak256("pause()")));
        assertEq(factory.predict(hotPk, 1 days, bytes32(0)), address(ctl));
        assertTrue(factory.isDeployed(address(ctl)));
    }

    function test_v1QueueExecuteStillWorks() public {
        MockOwnable o = new MockOwnable(address(ctl));
        bytes memory data = abi.encodeWithSelector(MockOwnable.setValue.selector, 7);
        bytes32 id = ctl.hashOp(address(o), 0, data, bytes32(0));
        ctl.queue(address(o), 0, data, bytes32(0), mock.sign(hotPk, _opDigest(0, 1, id)));
        vm.warp(block.timestamp + 1 days);
        ctl.execute(address(o), 0, data, bytes32(0));
        assertEq(o.value(), 7);
    }

    function test_implementationIsLocked() public {
        LatchControllerV2 impl = LatchControllerV2(payable(factory.implementation()));
        vm.expectRevert(LatchController.AlreadyInitialized.selector);
        impl.initialize(hotPk, 1 days);
    }

    // ------------------------------------------------------------------ cold key

    function test_coldKey_offByDefault() public view {
        assertEq(ctl.coldKeyHash(), bytes32(0));
        assertEq(ctl.coldPublicKey().length, 0);
        assertEq(ctl.breakGlassNonce(), 0);
    }

    function test_coldKey_installRotateClear() public {
        (bytes memory data, bytes32 salt) = _queueColdKey(coldPk);
        vm.expectEmit(address(ctl));
        emit ColdKeySet(bytes32(0), keccak256(coldPk));
        ctl.execute(address(ctl), 0, data, salt);
        assertEq(ctl.coldKeyHash(), keccak256(coldPk));
        assertEq(ctl.coldPublicKey(), coldPk);

        bytes memory rotated = fakePk(100);
        (data, salt) = _queueColdKey(rotated);
        vm.expectEmit(address(ctl));
        emit ColdKeySet(keccak256(coldPk), keccak256(rotated));
        ctl.execute(address(ctl), 0, data, salt);
        assertEq(ctl.coldKeyHash(), keccak256(rotated));

        _installColdKey("");
        assertEq(ctl.coldKeyHash(), bytes32(0));
        assertEq(ctl.coldPublicKey().length, 0);
    }

    function test_setColdKey_onlySelf() public {
        vm.expectRevert(LatchController.OnlySelf.selector);
        ctl.setColdKey(coldPk);
    }

    function test_setColdKey_wrongLength() public {
        bytes memory data = abi.encodeWithSelector(LatchControllerV2.setColdKey.selector, new bytes(1311));
        bytes32 id = ctl.hashOp(address(ctl), 0, data, bytes32(0));
        ctl.queue(address(ctl), 0, data, bytes32(0), mock.sign(hotPk, _opDigest(0, 1, id)));
        vm.warp(block.timestamp + 1 days);
        vm.expectRevert(
            abi.encodeWithSelector(
                LatchController.CallFailed.selector, abi.encodeWithSelector(bytes4(keccak256("InvalidPublicKey()")))
            )
        );
        ctl.execute(address(ctl), 0, data, bytes32(0));
    }

    function test_setColdKey_refusesTheHotKey() public {
        bytes memory data = abi.encodeWithSelector(LatchControllerV2.setColdKey.selector, hotPk);
        bytes32 id = ctl.hashOp(address(ctl), 0, data, bytes32(0));
        ctl.queue(address(ctl), 0, data, bytes32(0), mock.sign(hotPk, _opDigest(0, 1, id)));
        vm.warp(block.timestamp + 1 days);
        vm.expectRevert(
            abi.encodeWithSelector(
                LatchController.CallFailed.selector, abi.encodeWithSelector(LatchControllerV2.ColdKeyIsHotKey.selector)
            )
        );
        ctl.execute(address(ctl), 0, data, bytes32(0));
    }

    // ------------------------------------------------------------------ break-glass pause

    function test_breakGlass_digestMatchesSpec() public {
        _installColdKey(coldPk);
        assertEq(ctl.breakGlassDigest(address(target)), _bgDigest(0, address(target)));
    }

    function test_breakGlass_pausesTargetInOneBlock() public {
        _installColdKey(coldPk);
        bytes32 digest = ctl.breakGlassDigest(address(target));
        bytes memory sig = mock.sign(coldPk, digest);
        uint256 t0 = block.timestamp;

        vm.expectEmit(address(ctl));
        emit BreakGlassPauseExecuted(address(target), 0, digest);
        vm.prank(anyone); // the signature authorises, not the sender
        ctl.breakGlassPause(address(target), sig);

        assertTrue(target.paused());
        assertEq(block.timestamp, t0);
        assertEq(ctl.breakGlassNonce(), 1);
    }

    function test_breakGlass_offByDefault() public {
        bytes memory sig = mock.sign(coldPk, _bgDigest(0, address(target)));
        vm.expectRevert(LatchControllerV2.ColdKeyNotSet.selector);
        ctl.breakGlassPause(address(target), sig);
    }

    function test_breakGlass_hotKeyCannotPause() public {
        _installColdKey(coldPk);
        bytes memory sig = mock.sign(hotPk, ctl.breakGlassDigest(address(target)));
        vm.expectRevert(LatchController.InvalidSignature.selector);
        ctl.breakGlassPause(address(target), sig);
    }

    function test_breakGlass_coldKeyCannotQueue() public {
        _installColdKey(coldPk);
        MockOwnable o = new MockOwnable(address(ctl));
        bytes memory data = abi.encodeWithSelector(MockOwnable.transferOwnership.selector, anyone);
        bytes32 id = ctl.hashOp(address(o), 0, data, bytes32(0));
        bytes memory sig = mock.sign(coldPk, _opDigest(ctl.nonce(), 1, id));
        vm.expectRevert(LatchController.InvalidSignature.selector);
        ctl.queue(address(o), 0, data, bytes32(0), sig);
    }

    function test_breakGlass_signatureIsSingleUse() public {
        _installColdKey(coldPk);
        bytes memory sig = mock.sign(coldPk, ctl.breakGlassDigest(address(target)));
        ctl.breakGlassPause(address(target), sig);
        // same signature, same target: the nonce moved on
        vm.expectRevert(LatchController.InvalidSignature.selector);
        ctl.breakGlassPause(address(target), sig);
    }

    function test_breakGlass_signatureBoundToTarget() public {
        _installColdKey(coldPk);
        MockPausable other = new MockPausable(address(ctl));
        bytes memory sig = mock.sign(coldPk, ctl.breakGlassDigest(address(target)));
        vm.expectRevert(LatchController.InvalidSignature.selector);
        ctl.breakGlassPause(address(other), sig);
        assertFalse(other.paused());
    }

    function test_breakGlass_targetWithoutPause_reverts() public {
        _installColdKey(coldPk);
        MockUnpausable up = new MockUnpausable();
        bytes memory sig = mock.sign(coldPk, ctl.breakGlassDigest(address(up)));
        vm.expectRevert(abi.encodeWithSelector(LatchControllerV2.BreakGlassCallFailed.selector, bytes("")));
        ctl.breakGlassPause(address(up), sig);
        assertEq(ctl.breakGlassNonce(), 0); // nothing consumed
    }

    function test_breakGlass_targetWithoutCode_reverts() public {
        _installColdKey(coldPk);
        bytes memory sig = mock.sign(coldPk, ctl.breakGlassDigest(anyone));
        vm.expectRevert(abi.encodeWithSelector(LatchControllerV2.BreakGlassNoCode.selector, anyone));
        ctl.breakGlassPause(anyone, sig);
    }

    function test_breakGlass_controllerNotPauser_reverts() public {
        _installColdKey(coldPk);
        MockPausable notOurs = new MockPausable(anyone);
        bytes memory sig = mock.sign(coldPk, ctl.breakGlassDigest(address(notOurs)));
        vm.expectRevert(
            abi.encodeWithSelector(
                LatchControllerV2.BreakGlassCallFailed.selector, abi.encodeWithSelector(MockPausable.NotPauser.selector)
            )
        );
        ctl.breakGlassPause(address(notOurs), sig);
    }

    function test_breakGlass_doesNotTouchNonceQueueOrFunds() public {
        _installColdKey(coldPk);
        vm.deal(address(ctl), 10 ether);
        (uint256 nonceBefore, uint64 delayBefore, bytes32 keyBefore) = ctl.controllerState();

        ctl.breakGlassPause(address(target), mock.sign(coldPk, ctl.breakGlassDigest(address(target))));

        (uint256 nonceAfter, uint64 delayAfter, bytes32 keyAfter) = ctl.controllerState();
        assertEq(nonceAfter, nonceBefore);
        assertEq(delayAfter, delayBefore);
        assertEq(keyAfter, keyBefore);
        assertEq(address(ctl).balance, 10 ether);
        assertEq(anyone.balance, 0);
    }

    function test_breakGlass_oldColdKeyRejectedAfterRotation() public {
        _installColdKey(coldPk);
        bytes memory oldSig = mock.sign(coldPk, ctl.breakGlassDigest(address(target)));
        _installColdKey(fakePk(200));
        vm.expectRevert(LatchController.InvalidSignature.selector);
        ctl.breakGlassPause(address(target), oldSig);
    }

    function test_breakGlass_offAgainAfterClear() public {
        _installColdKey(coldPk);
        bytes memory sig = mock.sign(coldPk, ctl.breakGlassDigest(address(target)));
        _installColdKey("");
        vm.expectRevert(LatchControllerV2.ColdKeyNotSet.selector);
        ctl.breakGlassPause(address(target), sig);
    }

    function testFuzz_breakGlass_nonceAdvancesOncePerPause(uint8 raw) public {
        _installColdKey(coldPk);
        uint256 rounds = (raw % 5) + 1;
        for (uint256 i = 0; i < rounds; ++i) {
            MockPausable p = new MockPausable(address(ctl));
            assertEq(ctl.breakGlassDigest(address(p)), _bgDigest(i, address(p)));
            ctl.breakGlassPause(address(p), mock.sign(coldPk, ctl.breakGlassDigest(address(p))));
            assertTrue(p.paused());
        }
        assertEq(ctl.breakGlassNonce(), rounds);
        assertEq(ctl.nonce(), 1); // only the setColdKey queue used the main nonce
    }
}
