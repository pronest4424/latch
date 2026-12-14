// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {LatchTestBase} from "../utils/LatchTestBase.sol";
import {MockMLDSAVerifier} from "../utils/Mocks.sol";
import {IMLDSA44Verifier} from "../../src/interfaces/IVerifiers.sol";
import {LatchAccount} from "../../src/LatchAccount.sol";
import {LatchAccountBase} from "../../src/LatchAccountBase.sol";
import {LatchAccountFactory} from "../../src/LatchAccountFactory.sol";

/// @dev The owner spends, lowers and raises the daily limit; anyone tries to apply a raise; time moves.
///      Note what the limit is: native ETH spent per UTC calendar day (block.timestamp / 1 days), not a rolling
///      24-hour window. ERC-20 transfers are not limited. See test_limitIsPerUtcDay_notRolling below.
contract DailyLimitHandler is LatchTestBase {
    MockMLDSAVerifier public mock;
    LatchAccount public acct;
    bytes internal pk;
    address internal bob = makeAddr("bob");
    uint64 internal constant DEADLINE = 4_000_000_000;

    mapping(uint256 => uint256) public spentOnDay;
    uint256 public overLimit; // a spend that left the day's total above the limit in force
    uint256 public earlyRaise; // the limit went up less than LIMIT_RAISE_DELAY after the raise was asked for
    uint256 public raisedAt; // when the pending raise was scheduled (0 = none)
    uint256 public pendingTarget;

    constructor(MockMLDSAVerifier m, LatchAccount a, bytes memory pk_) {
        (mock, acct, pk) = (m, a, pk_);
    }

    function _signedRun(LatchAccountBase.Call[] memory c) internal returns (bool ok) {
        bytes memory sig = mock.sign(pk, acct.executeDigest(c, DEADLINE));
        try acct.execute(c, DEADLINE, sig) {
            ok = true;
        } catch {}
    }

    function _watch(uint256 before) internal {
        uint256 after_ = acct.dailyLimit();
        if (before != 0 && (after_ == 0 || after_ > before)) {
            if (raisedAt == 0 || block.timestamp < raisedAt + acct.LIMIT_RAISE_DELAY()) earlyRaise++;
            raisedAt = 0;
        }
    }

    function spend(uint256 amount) external {
        amount = bound(amount, 1, 3 ether);
        uint256 limitBefore = acct.dailyLimit();
        // the contract counts spending only while a limit is in force (0 = unlimited); so does this ledger
        if (_signedRun(one(bob, amount, "")) && limitBefore != 0) {
            uint256 day = block.timestamp / 1 days;
            spentOnDay[day] += amount;
            if (spentOnDay[day] > limitBefore) overLimit++;
        }
    }

    function setLimit(uint256 newLimit) external {
        newLimit = bound(newLimit, 0, 5 ether);
        uint256 before = acct.dailyLimit();
        if (_signedRun(one(address(acct), 0, abi.encodeCall(LatchAccountBase.setDailyLimit, (newLimit))))) {
            // a raise (from a non-zero limit to more, or to 0 = unlimited) is scheduled; anything else applies now
            if (before != 0 && (newLimit == 0 || newLimit > before)) (raisedAt, pendingTarget) = (block.timestamp, newLimit);
            else raisedAt = 0;
        }
        _watch(before);
    }

    function applyLimit() external {
        uint256 before = acct.dailyLimit();
        try acct.applyDailyLimit() {} catch {}
        _watch(before);
    }

    function cancel() external {
        if (_signedRun(one(address(acct), 0, abi.encodeCall(LatchAccountBase.cancelDailyLimit, ())))) raisedAt = 0;
    }

    function wait(uint256 s) external {
        vm.warp(block.timestamp + bound(s, 0, 2 days));
    }
}

/// @notice ETH spent per UTC day while a limit is in force never exceeds that limit, and a higher limit never applies sooner than
///         LIMIT_RAISE_DELAY (1 day) after it was asked for.
contract DailyLimitInvariantTest is LatchTestBase {
    DailyLimitHandler handler;
    LatchAccount acct;
    MockMLDSAVerifier mock;
    bytes pk;
    address bob = makeAddr("bob");

    function setUp() public {
        vm.warp(1_700_000_000);
        mock = new MockMLDSAVerifier();
        LatchAccountFactory f = new LatchAccountFactory(IMLDSA44Verifier(address(mock)));
        pk = fakePk(3);
        acct = LatchAccount(payable(f.create(pk, address(0), 0, 1 ether, bytes32(0))));
        vm.deal(address(acct), 1_000 ether);
        handler = new DailyLimitHandler(mock, acct, pk);
        targetContract(address(handler));
    }

    function invariant_neverOverTheDaysLimit() public view {
        assertEq(handler.overLimit(), 0);
    }

    function invariant_raiseNeverEarly() public view {
        assertEq(handler.earlyRaise(), 0);
    }

    /// @dev Documents the window: per UTC calendar day. Just before and just after midnight UTC, two full limits can
    ///      be spent within a few seconds of each other. This is how the contract is specified, not a bug, and the
    ///      threat model says so; the invariant above is stated per calendar day for that reason.
    function test_limitIsPerUtcDay_notRolling() public {
        uint64 deadline = 4_000_000_000;
        vm.warp((block.timestamp / 1 days + 1) * 1 days - 10); // 10 s before midnight UTC
        LatchAccountBase.Call[] memory c = one(bob, 1 ether, "");
        acct.execute(c, deadline, mock.sign(pk, acct.executeDigest(c, deadline)));
        vm.warp(block.timestamp + 20); // 10 s after midnight
        acct.execute(c, deadline, mock.sign(pk, acct.executeDigest(c, deadline)));
        assertEq(bob.balance, 2 ether); // 2x the limit within 20 seconds, one limit per calendar day
        LatchAccountBase.Call[] memory more = one(bob, 1, "");
        bytes memory sig = mock.sign(pk, acct.executeDigest(more, deadline));
        vm.expectRevert(abi.encodeWithSelector(LatchAccountBase.DailyLimitExceeded.selector, 1, 0));
        acct.execute(more, deadline, sig);
    }
}
