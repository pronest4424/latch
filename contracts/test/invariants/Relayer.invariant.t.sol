// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {LatchTestBase} from "../utils/LatchTestBase.sol";
import {MockMLDSAVerifier, MockTarget} from "../utils/Mocks.sol";
import {IMLDSA44Verifier} from "../../src/interfaces/IVerifiers.sol";
import {LatchAccount} from "../../src/LatchAccount.sol";
import {LatchAccountBase} from "../../src/LatchAccountBase.sol";
import {LatchAccountFactory} from "../../src/LatchAccountFactory.sol";

/// @dev The relayer (any wallet that pays gas) next to an owner who signs. The owner's actions are signed with the
///      account key; every relayer action uses anything except a fresh owner signature: made-up signatures,
///      replays, tampered calls with a real signature, direct calls to self-only functions.
contract RelayerHandler is LatchTestBase {
    LatchAccount public acct;
    MockMLDSAVerifier public mock;
    MockTarget public target;
    bytes internal pk;
    address internal relayer = makeAddr("relayer");
    address internal bob = makeAddr("bob");
    uint64 internal constant DEADLINE = 4_000_000_000;

    uint256 public legitExecutes;
    uint256 public legitOut;
    uint256 public lastStored;
    uint256 public relayerSuccesses;

    // the last owner-signed payload, for replays and tampering
    bool internal haveLast;
    bool internal lastIsPay;
    uint256 internal lastArg;
    bytes internal lastSig;

    constructor(LatchAccount acct_, MockMLDSAVerifier mock_, MockTarget target_, bytes memory pk_) {
        acct = acct_;
        mock = mock_;
        target = target_;
        pk = pk_;
    }

    function _calls(bool pay, uint256 arg) internal view returns (LatchAccountBase.Call[] memory) {
        return pay ? one(bob, arg, "") : one(address(target), 0, abi.encodeCall(MockTarget.store, (arg)));
    }

    // ---- owner (signs with the account key), relayed by the relayer
    function ownerStore(uint256 v) external {
        v = bound(v, 1, type(uint128).max);
        LatchAccountBase.Call[] memory c = _calls(false, v);
        bytes memory sig = mock.sign(pk, acct.executeDigest(c, DEADLINE));
        vm.prank(relayer);
        acct.execute(c, DEADLINE, sig);
        legitExecutes++;
        lastStored = v;
        (haveLast, lastIsPay, lastArg, lastSig) = (true, false, v, sig);
    }

    function ownerPay(uint256 amount) external {
        amount = bound(amount, 0, 0.05 ether);
        LatchAccountBase.Call[] memory c = _calls(true, amount);
        bytes memory sig = mock.sign(pk, acct.executeDigest(c, DEADLINE));
        vm.prank(relayer);
        acct.execute(c, DEADLINE, sig);
        legitExecutes++;
        legitOut += amount;
        (haveLast, lastIsPay, lastArg, lastSig) = (true, true, amount, sig);
    }

    // ---- relayer on its own
    function relayerForge(address to, uint256 value, bytes calldata data, bytes calldata sig) external {
        value = bound(value, 0, 1 ether);
        vm.prank(relayer);
        try acct.execute(one(to, value, data), DEADLINE, sig) {
            relayerSuccesses++;
        } catch {}
    }

    function relayerReplay() external {
        if (!haveLast) return;
        vm.prank(relayer);
        try acct.execute(_calls(lastIsPay, lastArg), DEADLINE, lastSig) {
            relayerSuccesses++;
        } catch {}
    }

    function relayerTamper(uint256 newArg, bool flipKind) external {
        if (!haveLast) return;
        newArg = bound(newArg, 0, 1 ether);
        if (newArg == lastArg && !flipKind) newArg = lastArg + 1;
        vm.prank(relayer);
        try acct.execute(_calls(flipKind ? !lastIsPay : lastIsPay, newArg), DEADLINE, lastSig) {
            relayerSuccesses++;
        } catch {}
    }

    function relayerSelfOnly(uint256 x, address a) external {
        vm.startPrank(relayer);
        try acct.setDailyLimit(x) {
            relayerSuccesses++;
        } catch {}
        try acct.setGuardian(a, uint64(bound(x, 1 days, 90 days))) {
            relayerSuccesses++;
        } catch {}
        try acct.rotateKey(fakePk(x)) {
            relayerSuccesses++;
        } catch {}
        try acct.cancelDailyLimit() {
            relayerSuccesses++;
        } catch {}
        vm.stopPrank();
    }

    function relayerErc1271(bytes32 hash, bytes calldata sig) external {
        // a made-up signature must never pass ERC-1271 either
        if (acct.isValidSignature(hash, sig) == 0x1626ba7e) relayerSuccesses++;
    }

    function relayerErc1271Replay(bytes32 hash) external {
        // an execute signature is not an ERC-1271 signature (different tag in the digest)
        if (haveLast && acct.isValidSignature(hash, lastSig) == 0x1626ba7e) relayerSuccesses++;
    }
}

/// @notice A relayer can never make a LatchAccount do anything the account key did not sign.
contract RelayerInvariantTest is LatchTestBase {
    RelayerHandler handler;
    LatchAccount acct;
    MockTarget target;
    bytes pk;
    address guardian = makeAddr("guardian");
    uint256 constant START = 10 ether;

    function setUp() public {
        vm.warp(1_700_000_000);
        MockMLDSAVerifier mock = new MockMLDSAVerifier();
        LatchAccountFactory factory = new LatchAccountFactory(IMLDSA44Verifier(address(mock)));
        pk = fakePk(1);
        acct = LatchAccount(payable(factory.create(pk, guardian, 2 days, 0, bytes32(0))));
        target = new MockTarget();
        vm.deal(address(acct), START);
        handler = new RelayerHandler(acct, mock, target, pk);
        targetContract(address(handler));
    }

    function invariant_relayerNeverSucceedsAlone() public view {
        assertEq(handler.relayerSuccesses(), 0);
    }

    function invariant_nonceCountsOnlyOwnerSignedRuns() public view {
        assertEq(acct.nonce(), handler.legitExecutes());
    }

    function invariant_fundsMoveOnlyAsSigned() public view {
        assertEq(address(acct).balance, START - handler.legitOut());
        assertEq(target.stored(), handler.lastStored());
    }

    function invariant_keyGuardianLimitUnchanged() public view {
        assertEq(acct.keyHash(), keccak256(pk));
        assertEq(acct.guardian(), guardian);
        assertEq(acct.dailyLimit(), 0);
    }
}
