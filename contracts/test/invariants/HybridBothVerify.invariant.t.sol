// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {LatchTestBase} from "../utils/LatchTestBase.sol";
import {MockMLDSAVerifier, MockSLHVerifier} from "../utils/Mocks.sol";
import {IMLDSA44Verifier, ISLHDSAVerifier} from "../../src/interfaces/IVerifiers.sol";
import {LatchHybridAccount} from "../../src/LatchHybridAccount.sol";
import {LatchAccountBase} from "../../src/LatchAccountBase.sol";
import {LatchHybridFactory} from "../../src/LatchHybridFactory.sol";

/// @dev Someone who has broken (or stolen) ONE of the two keys: they can make valid ML-DSA signatures, or valid
///      SLH-DSA signatures, but not both. The real owner signs with both.
contract HybridHandler is LatchTestBase {
    MockMLDSAVerifier public mm;
    MockSLHVerifier public ms;
    LatchHybridAccount public acct;
    bytes internal pk;
    bytes32 internal slhPk;
    address internal bob = makeAddr("bob");
    uint64 internal constant DEADLINE = 4_000_000_000;

    uint256 public legit;
    uint256 public legitOut;
    uint256 public oneKeySuccesses;

    constructor(MockMLDSAVerifier mm_, MockSLHVerifier ms_, LatchHybridAccount a, bytes memory pk_, bytes32 slh) {
        (mm, ms, acct, pk, slhPk) = (mm_, ms_, a, pk_, slh);
    }

    function _calls(uint256 amount) internal view returns (LatchAccountBase.Call[] memory) {
        return one(bob, amount, "");
    }

    function _try(uint256 amount, bytes memory mlSig, bytes memory slhSig) internal {
        try acct.execute(_calls(amount), DEADLINE, mlSig, slhSig) {
            oneKeySuccesses++;
        } catch {}
    }

    function owner(uint256 amount) external {
        amount = bound(amount, 0, 0.01 ether);
        bytes32 d = acct.executeDigest(_calls(amount), DEADLINE);
        acct.execute(_calls(amount), DEADLINE, mm.sign(pk, d), ms.sign(slhPk, d));
        legit++;
        legitOut += amount;
    }

    function onlyMldsa(uint256 amount, bytes calldata slhGuess) external {
        amount = bound(amount, 0, 0.01 ether);
        bytes32 d = acct.executeDigest(_calls(amount), DEADLINE);
        _try(amount, mm.sign(pk, d), slhGuess);
        _try(amount, mm.sign(pk, d), "");
        _try(amount, mm.sign(pk, d), ms.sign(keccak256("another slh key"), d));
    }

    function onlySlh(uint256 amount, bytes calldata mlGuess) external {
        amount = bound(amount, 0, 0.01 ether);
        bytes32 d = acct.executeDigest(_calls(amount), DEADLINE);
        _try(amount, mlGuess, ms.sign(slhPk, d));
        _try(amount, "", ms.sign(slhPk, d));
        _try(amount, mm.sign(fakePk(2), d), ms.sign(slhPk, d));
    }

    /// both keys, but over different digests (e.g. two different transactions)
    function mismatched(uint256 a1, uint256 a2) external {
        a1 = bound(a1, 0, 0.01 ether);
        a2 = bound(a2, 0, 0.01 ether);
        if (a1 == a2) a2 = a1 + 1;
        bytes32 d1 = acct.executeDigest(_calls(a1), DEADLINE);
        bytes32 d2 = acct.executeDigest(_calls(a2), DEADLINE);
        _try(a1, mm.sign(pk, d1), ms.sign(slhPk, d2));
        _try(a2, mm.sign(pk, d1), ms.sign(slhPk, d2));
    }
}

/// @notice LatchHybridAccount runs a call only with BOTH a valid ML-DSA-44 and a valid SLH-DSA signature over the
///         same digest; one key alone never succeeds.
contract HybridBothVerifyInvariantTest is LatchTestBase {
    HybridHandler handler;
    LatchHybridAccount acct;

    function setUp() public {
        vm.warp(1_700_000_000);
        MockMLDSAVerifier mm = new MockMLDSAVerifier();
        MockSLHVerifier ms = new MockSLHVerifier();
        LatchHybridFactory f = new LatchHybridFactory(IMLDSA44Verifier(address(mm)), ISLHDSAVerifier(address(ms)));
        bytes memory pk = fakePk(1);
        bytes32 slhPk = keccak256("slh-1");
        acct = LatchHybridAccount(payable(f.create(pk, slhPk, address(0), 0, 0, bytes32(0))));
        vm.deal(address(acct), 10 ether);
        handler = new HybridHandler(mm, ms, acct, pk, slhPk);
        targetContract(address(handler));
    }

    function invariant_oneKeyNeverEnough() public view {
        assertEq(handler.oneKeySuccesses(), 0);
    }

    function invariant_onlyBothKeyRunsCount() public view {
        assertEq(acct.nonce(), handler.legit());
        assertEq(address(acct).balance, 10 ether - handler.legitOut());
    }
}
