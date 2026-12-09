// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {LatchTestBase} from "./utils/LatchTestBase.sol";
import {MockMLDSAVerifier, MockSLHVerifier} from "./utils/Mocks.sol";
import {IMLDSA44Verifier, ISLHDSAVerifier} from "../src/interfaces/IVerifiers.sol";
import {LatchHybridAccount} from "../src/LatchHybridAccount.sol";
import {LatchAccountBase} from "../src/LatchAccountBase.sol";
import {LatchHybridFactory} from "../src/LatchHybridFactory.sol";

/// @notice LatchHybridAccount logic with mock verifiers; real signatures are in E2E.t.sol.
contract LatchHybridAccountTest is LatchTestBase {
    MockMLDSAVerifier mm;
    MockSLHVerifier ms;
    LatchHybridFactory factory;
    LatchHybridAccount acct;
    bytes pk;
    bytes32 slhPk = keccak256("slh-1");
    address guardian = makeAddr("guardian");
    address bob = makeAddr("bob");
    uint64 constant DEADLINE = 2_000_000_000;

    function setUp() public {
        vm.warp(1_700_000_000);
        mm = new MockMLDSAVerifier();
        ms = new MockSLHVerifier();
        factory = new LatchHybridFactory(IMLDSA44Verifier(address(mm)), ISLHDSAVerifier(address(ms)));
        pk = fakePk(1);
        acct = LatchHybridAccount(payable(factory.create(pk, slhPk, guardian, 2 days, 0, bytes32(0))));
        vm.deal(address(acct), 10 ether);
    }

    function _digest(LatchAccountBase.Call[] memory calls) internal view returns (bytes32) {
        return specDigest(address(acct), acct.nonce(), DEADLINE, calls);
    }

    function test_initialState() public view {
        assertEq(acct.latchKind(), keccak256("latch.hybrid.v1"));
        assertEq(acct.slhPublicKey(), slhPk);
        assertEq(acct.keyHash(), keccak256(pk));
        assertEq(acct.publicKey(), pk);
        assertEq(address(acct.slhVerifier()), address(ms));
    }

    function test_execute_needsBothSignatures() public {
        LatchAccountBase.Call[] memory calls = one(bob, 1 ether, "");
        bytes32 d = _digest(calls);
        bytes memory good1 = mm.sign(pk, d);
        bytes memory good2 = ms.sign(slhPk, d);
        bytes memory bad1 = mm.sign(fakePk(2), d);
        bytes memory bad2 = ms.sign(keccak256("other"), d);

        vm.expectRevert(LatchAccountBase.InvalidSignature.selector);
        acct.execute(calls, DEADLINE, bad1, good2);
        vm.expectRevert(LatchAccountBase.InvalidSignature.selector);
        acct.execute(calls, DEADLINE, good1, bad2);
        vm.expectRevert(LatchAccountBase.InvalidSignature.selector);
        acct.execute(calls, DEADLINE, good1, "");
        // both signatures must be over the same digest
        bytes memory other = ms.sign(slhPk, keccak256("x"));
        vm.expectRevert(LatchAccountBase.InvalidSignature.selector);
        acct.execute(calls, DEADLINE, good1, other);

        acct.execute(calls, DEADLINE, good1, good2);
        assertEq(bob.balance, 1 ether);
        assertEq(acct.nonce(), 1);
        vm.expectRevert(LatchAccountBase.InvalidSignature.selector);
        acct.execute(calls, DEADLINE, good1, good2);
    }

    function test_erc1271() public view {
        bytes32 h = keccak256("hi");
        bytes32 d = acct.erc1271Digest(h);
        bytes memory sig = abi.encode(mm.sign(pk, d), ms.sign(slhPk, d));
        assertEq(acct.isValidSignature(h, sig), bytes4(0x1626ba7e));
        bytes memory half = abi.encode(mm.sign(pk, d), ms.sign(slhPk, h));
        assertEq(acct.isValidSignature(h, half), bytes4(0xffffffff));
    }

    function test_rotateKeys_onlySelf_andViaExecute() public {
        vm.expectRevert(LatchAccountBase.OnlySelf.selector);
        acct.rotateKeys(fakePk(2), keccak256("slh-2"));

        bytes memory pk2 = fakePk(2);
        bytes32 slh2 = keccak256("slh-2");
        LatchAccountBase.Call[] memory calls =
            one(address(acct), 0, abi.encodeCall(LatchHybridAccount.rotateKeys, (pk2, slh2)));
        bytes32 d = _digest(calls);
        acct.execute(calls, DEADLINE, mm.sign(pk, d), ms.sign(slhPk, d));
        assertEq(acct.keyHash(), keccak256(pk2));
        assertEq(acct.slhPublicKey(), slh2);

        calls = one(bob, 1, "");
        d = _digest(calls);
        bytes memory m2 = mm.sign(pk2, d);
        bytes memory sOld = ms.sign(slhPk, d);
        bytes memory sNew = ms.sign(slh2, d);
        vm.expectRevert(LatchAccountBase.InvalidSignature.selector);
        acct.execute(calls, DEADLINE, m2, sOld); // old SLH key
        acct.execute(calls, DEADLINE, m2, sNew);
    }

    function test_rejectsZeroSlhKey() public {
        vm.expectRevert(LatchHybridAccount.InvalidSlhPublicKey.selector);
        factory.create(pk, bytes32(0), address(0), 0, 0, bytes32(uint256(5)));
    }

    function test_recovery_replacesBothKeys() public {
        bytes memory pk2 = fakePk(2);
        bytes32 slh2 = keccak256("slh-2");
        vm.prank(guardian);
        acct.initiateRecovery(pk2, slh2);
        assertEq(acct.pendingRecoverySlhPublicKey(), slh2);
        vm.warp(block.timestamp + 2 days);
        acct.executeRecovery();
        assertEq(acct.keyHash(), keccak256(pk2));
        assertEq(acct.publicKey(), pk2);
        assertEq(acct.slhPublicKey(), slh2);
        assertEq(acct.pendingRecoverySlhPublicKey(), bytes32(0));
        assertEq(acct.nonce(), 1);
    }

    function test_recovery_cancelClearsSlh() public {
        vm.prank(guardian);
        acct.initiateRecovery(fakePk(2), keccak256("slh-2"));
        LatchAccountBase.Call[] memory calls =
            one(address(acct), 0, abi.encodeCall(LatchAccountBase.cancelRecovery, ()));
        bytes32 d = _digest(calls);
        acct.execute(calls, DEADLINE, mm.sign(pk, d), ms.sign(slhPk, d));
        assertEq(acct.pendingRecoverySlhPublicKey(), bytes32(0));
        vm.expectRevert(LatchAccountBase.NoPendingRecovery.selector);
        acct.executeRecovery();
    }

    function test_dailyLimit_appliesToHybrid() public {
        LatchHybridAccount limited =
            LatchHybridAccount(payable(factory.create(pk, slhPk, address(0), 0, 1 ether, bytes32(uint256(3)))));
        vm.deal(address(limited), 5 ether);
        LatchAccountBase.Call[] memory calls = one(bob, 2 ether, "");
        bytes32 d = specDigest(address(limited), 0, DEADLINE, calls);
        bytes memory a = mm.sign(pk, d);
        bytes memory b = ms.sign(slhPk, d);
        vm.expectRevert(abi.encodeWithSelector(LatchAccountBase.DailyLimitExceeded.selector, 2 ether, 1 ether));
        limited.execute(calls, DEADLINE, a, b);
    }
}
