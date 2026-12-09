// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {LatchTestBase} from "./utils/LatchTestBase.sol";
import {MockMLDSAVerifier, MockSLHVerifier} from "./utils/Mocks.sol";
import {IMLDSA44Verifier, ISLHDSAVerifier} from "../src/interfaces/IVerifiers.sol";
import {LatchAccount} from "../src/LatchAccount.sol";
import {LatchHybridAccount} from "../src/LatchHybridAccount.sol";
import {LatchController} from "../src/LatchController.sol";
import {LatchAccountFactory} from "../src/LatchAccountFactory.sol";
import {LatchHybridFactory} from "../src/LatchHybridFactory.sol";
import {LatchControllerFactory} from "../src/LatchControllerFactory.sol";

contract FactoriesTest is LatchTestBase {
    MockMLDSAVerifier mm;
    MockSLHVerifier ms;
    LatchAccountFactory af;
    LatchHybridFactory hf;
    LatchControllerFactory cf;
    bytes pk;
    address guardian = makeAddr("guardian");
    address attacker = makeAddr("attacker");

    function setUp() public {
        mm = new MockMLDSAVerifier();
        ms = new MockSLHVerifier();
        af = new LatchAccountFactory(IMLDSA44Verifier(address(mm)));
        hf = new LatchHybridFactory(IMLDSA44Verifier(address(mm)), ISLHDSAVerifier(address(ms)));
        cf = new LatchControllerFactory(IMLDSA44Verifier(address(mm)));
        pk = fakePk(1);
    }

    function test_account_predictEqualsDeployed_andIdempotent() public {
        bytes32 salt = keccak256("s");
        address p = af.predict(pk, guardian, 2 days, 1 ether, salt);
        assertEq(p.code.length, 0);
        assertFalse(af.isDeployed(p));
        address a = af.create(pk, guardian, 2 days, 1 ether, salt);
        assertEq(a, p);
        assertTrue(af.isDeployed(a));
        assertEq(LatchAccount(payable(a)).keyHash(), keccak256(pk));
        assertEq(LatchAccount(payable(a)).guardian(), guardian);
        assertEq(LatchAccount(payable(a)).dailyLimit(), 1 ether);
        // idempotent
        assertEq(af.create(pk, guardian, 2 days, 1 ether, salt), a);
        // the address is the CREATE2 address of an ERC-1167 proxy with the key-bound salt
        bytes32 s2 = keccak256(abi.encode(keccak256(pk), guardian, uint64(2 days), uint256(1 ether), salt));
        assertEq(af.deploymentSalt(keccak256(pk), guardian, 2 days, 1 ether, salt), s2);
        bytes32 initHash = keccak256(
            abi.encodePacked(
                hex"3d602d80600a3d3981f3363d3d373d3d3d363d73", af.implementation(), hex"5af43d82803e903d91602b57fd5bf3"
            )
        );
        assertEq(a, vm.computeCreate2Address(s2, initHash, address(af)));
    }

    function test_account_addressIsBoundToKeyAndSetup() public {
        bytes32 salt = bytes32(0);
        address victim = af.predict(pk, guardian, 2 days, 0, salt);
        // the attacker uses the same user salt but another key / guardian / limit: different addresses
        vm.startPrank(attacker);
        address a1 = af.create(fakePk(66), guardian, 2 days, 0, salt);
        address a2 = af.create(pk, attacker, 2 days, 0, salt);
        address a3 = af.create(pk, guardian, 2 days, 100 ether, salt);
        address a4 = af.create(pk, guardian, 3 days, 0, salt);
        vm.stopPrank();
        assertTrue(a1 != victim && a2 != victim && a3 != victim && a4 != victim);
        assertEq(victim.code.length, 0);
        // anyone may deploy the victim's own configuration for them; it ends up exactly as predicted
        vm.prank(attacker);
        address v = af.create(pk, guardian, 2 days, 0, salt);
        assertEq(v, victim);
        assertEq(LatchAccount(payable(v)).keyHash(), keccak256(pk));
        assertEq(LatchAccount(payable(v)).guardian(), guardian);
    }

    function test_account_counterfactualFunds() public {
        address p = af.predict(pk, address(0), 0, 0, bytes32(0));
        vm.deal(p, 3 ether);
        af.create(pk, address(0), 0, 0, bytes32(0));
        assertEq(p.balance, 3 ether);
    }

    function test_hybrid_predictEqualsDeployed() public {
        bytes32 slh = keccak256("slh");
        address p = hf.predict(pk, slh, guardian, 1 days, 0, bytes32(uint256(4)));
        address a = hf.create(pk, slh, guardian, 1 days, 0, bytes32(uint256(4)));
        assertEq(a, p);
        assertTrue(hf.isDeployed(a));
        assertEq(hf.create(pk, slh, guardian, 1 days, 0, bytes32(uint256(4))), a);
        assertEq(LatchHybridAccount(payable(a)).slhPublicKey(), slh);
        // another SLH key gives another address
        assertTrue(hf.predict(pk, keccak256("slh2"), guardian, 1 days, 0, bytes32(uint256(4))) != a);
    }

    function test_controller_predictEqualsDeployed() public {
        address p = cf.predict(pk, 2 hours, bytes32(uint256(1)));
        address c = cf.create(pk, 2 hours, bytes32(uint256(1)));
        assertEq(c, p);
        assertTrue(cf.isDeployed(c));
        assertFalse(cf.isDeployed(address(0xdead)));
        assertEq(cf.create(pk, 2 hours, bytes32(uint256(1))), c);
        assertEq(LatchController(payable(c)).delay(), 2 hours);
        assertTrue(cf.predict(fakePk(2), 2 hours, bytes32(uint256(1))) != c);
        assertTrue(cf.predict(pk, 3 hours, bytes32(uint256(1))) != c);
    }
}
