// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {LatchTestBase} from "./utils/LatchTestBase.sol";
import {MockMLDSAVerifier, MockOwnable} from "./utils/Mocks.sol";
import {IMLDSA44Verifier} from "../src/interfaces/IVerifiers.sol";
import {LatchController} from "../src/LatchController.sol";
import {LatchControllerFactory} from "../src/LatchControllerFactory.sol";

/// @notice LatchController logic with a mock verifier; real signatures are in E2E.t.sol.
contract LatchControllerTest is LatchTestBase {
    MockMLDSAVerifier mock;
    LatchControllerFactory factory;
    LatchController ctl;
    MockOwnable owned;
    bytes pk;
    address anyone = makeAddr("anyone");

    event Queued(bytes32 indexed opId, address indexed target, uint256 value, bytes data, bytes32 salt, uint64 eta);
    event Executed(bytes32 indexed opId, address indexed target, uint256 value, bytes data, bytes32 salt);
    event Cancelled(bytes32 indexed opId);
    event DelayChanged(uint64 oldDelay, uint64 newDelay);

    function setUp() public {
        vm.warp(1_700_000_000);
        mock = new MockMLDSAVerifier();
        factory = new LatchControllerFactory(IMLDSA44Verifier(address(mock)));
        pk = fakePk(1);
        ctl = LatchController(payable(factory.create(pk, 1 days, bytes32(0))));
        owned = new MockOwnable(address(ctl));
    }

    function _specDigest(uint256 nonce, uint8 action, bytes32 opId) internal view returns (bytes32) {
        return keccak256(abi.encode(keccak256("latch.controller.v1"), block.chainid, address(ctl), nonce, action, opId));
    }

    function _queue(address target, uint256 value, bytes memory data, bytes32 salt) internal returns (bytes32 id) {
        id = keccak256(abi.encode(target, value, keccak256(data), salt));
        bytes memory sig = mock.sign(pk, _specDigest(ctl.nonce(), 1, id));
        vm.prank(anyone);
        assertEq(ctl.queue(target, value, data, salt, sig), id);
    }

    function test_initialState() public view {
        (uint256 n, uint64 d, bytes32 kh) = ctl.controllerState();
        assertEq(n, 0);
        assertEq(d, 1 days);
        assertEq(kh, keccak256(pk));
        assertEq(ctl.delay(), 1 days);
        assertEq(ctl.latchKind(), keccak256("latch.controller.v1"));
        assertEq(ctl.publicKey(), pk);
        assertEq(ctl.GRACE(), 14 days);
        assertEq(ctl.MIN_DELAY(), 1 hours);
        assertEq(ctl.MAX_DELAY(), 30 days);
        assertEq(owned.owner(), address(ctl));
    }

    function test_digestsMatchSpec() public view {
        bytes memory data = abi.encodeCall(MockOwnable.setValue, (1));
        bytes32 id = ctl.hashOp(address(owned), 0, data, bytes32(uint256(1)));
        assertEq(id, keccak256(abi.encode(address(owned), uint256(0), keccak256(data), bytes32(uint256(1)))));
        assertEq(ctl.opDigest(1, id), _specDigest(0, 1, id));
        assertEq(ctl.opDigest(2, id), _specDigest(0, 2, id));
    }

    function test_queueExecute_asOwner() public {
        bytes memory data = abi.encodeCall(MockOwnable.setValue, (7));
        bytes32 id = keccak256(abi.encode(address(owned), uint256(0), keccak256(data), bytes32(0)));
        bytes memory sig = mock.sign(pk, _specDigest(0, 1, id));
        vm.expectEmit(address(ctl));
        emit Queued(id, address(owned), 0, data, bytes32(0), uint64(block.timestamp + 1 days));
        ctl.queue(address(owned), 0, data, bytes32(0), sig);
        assertEq(ctl.nonce(), 1);
        (uint8 st, uint64 eta) = ctl.getOp(id);
        assertEq(st, 1);
        assertEq(eta, block.timestamp + 1 days);

        vm.expectRevert(abi.encodeWithSelector(LatchController.OpNotReady.selector, id, eta));
        ctl.execute(address(owned), 0, data, bytes32(0));
        vm.warp(eta - 1);
        vm.expectRevert(abi.encodeWithSelector(LatchController.OpNotReady.selector, id, eta));
        ctl.execute(address(owned), 0, data, bytes32(0));

        vm.warp(eta);
        vm.expectEmit(address(ctl));
        emit Executed(id, address(owned), 0, data, bytes32(0));
        vm.prank(anyone);
        ctl.execute(address(owned), 0, data, bytes32(0));
        assertEq(owned.value(), 7);
        (st,) = ctl.getOp(id);
        assertEq(st, 2);
        vm.expectRevert(abi.encodeWithSelector(LatchController.OpNotQueued.selector, id));
        ctl.execute(address(owned), 0, data, bytes32(0));
        // nobody else can touch the protected contract
        vm.expectRevert(MockOwnable.NotOwner.selector);
        owned.setValue(8);
    }

    function test_grace() public {
        bytes memory data = abi.encodeCall(MockOwnable.setValue, (1));
        bytes32 id = _queue(address(owned), 0, data, bytes32(0));
        (, uint64 eta) = ctl.getOp(id);
        vm.warp(uint256(eta) + 14 days);
        vm.expectRevert(abi.encodeWithSelector(LatchController.OpExpired.selector, id, eta + 14 days));
        ctl.execute(address(owned), 0, data, bytes32(0));
        vm.warp(uint256(eta) + 14 days - 1);
        ctl.execute(address(owned), 0, data, bytes32(0));
        assertEq(owned.value(), 1);
    }

    function test_cancel() public {
        bytes memory data = abi.encodeCall(MockOwnable.transferOwnership, (anyone));
        bytes32 id = _queue(address(owned), 0, data, bytes32(0));
        // a QUEUE signature does not cancel
        bytes memory wrong = mock.sign(pk, _specDigest(1, 1, id));
        vm.expectRevert(LatchController.InvalidSignature.selector);
        ctl.cancel(id, wrong);
        bytes memory sig = mock.sign(pk, _specDigest(1, 2, id));
        vm.expectEmit(address(ctl));
        emit Cancelled(id);
        ctl.cancel(id, sig);
        assertEq(ctl.nonce(), 2);
        (uint8 st,) = ctl.getOp(id);
        assertEq(st, 3);
        vm.warp(block.timestamp + 2 days);
        vm.expectRevert(abi.encodeWithSelector(LatchController.OpNotQueued.selector, id));
        ctl.execute(address(owned), 0, data, bytes32(0));
        bytes memory sig2 = mock.sign(pk, _specDigest(2, 2, id));
        vm.expectRevert(abi.encodeWithSelector(LatchController.OpNotQueued.selector, id));
        ctl.cancel(id, sig2);
        assertEq(owned.owner(), address(ctl));
    }

    function test_queue_rejections() public {
        bytes memory data = abi.encodeCall(MockOwnable.setValue, (1));
        bytes32 id = keccak256(abi.encode(address(owned), uint256(0), keccak256(data), bytes32(0)));
        // wrong key, wrong nonce, wrong chain, altered data
        bytes memory s1 = mock.sign(fakePk(2), _specDigest(0, 1, id));
        bytes memory s2 = mock.sign(pk, _specDigest(1, 1, id));
        bytes memory sig = mock.sign(pk, _specDigest(0, 1, id));
        vm.expectRevert(LatchController.InvalidSignature.selector);
        ctl.queue(address(owned), 0, data, bytes32(0), s1);
        vm.expectRevert(LatchController.InvalidSignature.selector);
        ctl.queue(address(owned), 0, data, bytes32(0), s2);
        vm.expectRevert(LatchController.InvalidSignature.selector);
        ctl.queue(address(owned), 0, abi.encodeCall(MockOwnable.setValue, (2)), bytes32(0), sig);
        vm.chainId(4663);
        vm.expectRevert(LatchController.InvalidSignature.selector);
        ctl.queue(address(owned), 0, data, bytes32(0), sig);
        vm.chainId(31337);
        ctl.queue(address(owned), 0, data, bytes32(0), sig);
        // the same op cannot be queued twice; replaying the signature fails too
        vm.expectRevert(abi.encodeWithSelector(LatchController.OpAlreadyExists.selector, id));
        ctl.queue(address(owned), 0, data, bytes32(0), sig);
    }

    function test_setDelay_onlyViaQueue_andBounds() public {
        vm.expectRevert(LatchController.OnlySelf.selector);
        ctl.setDelay(2 days);

        bytes memory data = abi.encodeCall(LatchController.setDelay, (2 days));
        _queue(address(ctl), 0, data, bytes32(0));
        vm.warp(block.timestamp + 1 days);
        vm.expectEmit(address(ctl));
        emit DelayChanged(1 days, 2 days);
        ctl.execute(address(ctl), 0, data, bytes32(0));
        assertEq(ctl.delay(), 2 days);

        // out-of-range delays fail at execution
        bytes memory tooShort = abi.encodeCall(LatchController.setDelay, (1 hours - 1));
        _queue(address(ctl), 0, tooShort, bytes32(0));
        vm.warp(block.timestamp + 2 days);
        vm.expectRevert(
            abi.encodeWithSelector(
                LatchController.CallFailed.selector,
                abi.encodeWithSelector(LatchController.InvalidDelay.selector, uint64(1 hours - 1))
            )
        );
        ctl.execute(address(ctl), 0, tooShort, bytes32(0));
        bytes memory tooLong = abi.encodeCall(LatchController.setDelay, (30 days + 1));
        _queue(address(ctl), 0, tooLong, bytes32(0));
        vm.warp(block.timestamp + 2 days);
        vm.expectRevert();
        ctl.execute(address(ctl), 0, tooLong, bytes32(0));
    }

    function test_factoryDelayBounds() public {
        vm.expectRevert(abi.encodeWithSelector(LatchController.InvalidDelay.selector, uint64(1 hours - 1)));
        factory.create(pk, 1 hours - 1, bytes32(uint256(1)));
        vm.expectRevert(abi.encodeWithSelector(LatchController.InvalidDelay.selector, uint64(30 days + 1)));
        factory.create(pk, 30 days + 1, bytes32(uint256(1)));
        factory.create(pk, 1 hours, bytes32(uint256(1)));
        factory.create(pk, 30 days, bytes32(uint256(1)));
    }

    function test_rotateKey_viaQueue() public {
        vm.expectRevert(LatchController.OnlySelf.selector);
        ctl.rotateKey(fakePk(2));
        bytes memory pk2 = fakePk(2);
        bytes memory data = abi.encodeCall(LatchController.rotateKey, (pk2));
        _queue(address(ctl), 0, data, bytes32(0));
        vm.warp(block.timestamp + 1 days);
        ctl.execute(address(ctl), 0, data, bytes32(0));
        assertEq(ctl.keyHash(), keccak256(pk2));
        // old key can no longer queue
        bytes memory d2 = abi.encodeCall(MockOwnable.setValue, (5));
        bytes32 id = ctl.hashOp(address(owned), 0, d2, bytes32(0));
        bytes memory oldSig = mock.sign(pk, ctl.opDigest(1, id));
        bytes memory newSig = mock.sign(pk2, ctl.opDigest(1, id));
        vm.expectRevert(LatchController.InvalidSignature.selector);
        ctl.queue(address(owned), 0, d2, bytes32(0), oldSig);
        ctl.queue(address(owned), 0, d2, bytes32(0), newSig);
    }

    function test_executeWithValue_andFailurePropagates() public {
        vm.deal(address(ctl), 1 ether);
        address payable rcpt = payable(makeAddr("rcpt"));
        _queue(rcpt, 0.4 ether, "", bytes32(0));
        bytes memory bad = abi.encodeCall(MockOwnable.setValue, (1));
        _queue(address(this), 0, bad, bytes32(0)); // this test contract has no setValue
        vm.warp(block.timestamp + 1 days);
        ctl.execute(rcpt, 0.4 ether, "", bytes32(0));
        assertEq(rcpt.balance, 0.4 ether);
        vm.expectRevert(abi.encodeWithSelector(LatchController.CallFailed.selector, ""));
        ctl.execute(address(this), 0, bad, bytes32(0));
    }

    function test_cannotInitializeTwice() public {
        vm.expectRevert(LatchController.AlreadyInitialized.selector);
        ctl.initialize(pk, 1 days);
        LatchController impl = LatchController(payable(factory.implementation()));
        vm.expectRevert(LatchController.AlreadyInitialized.selector);
        impl.initialize(pk, 1 days);
    }
}
