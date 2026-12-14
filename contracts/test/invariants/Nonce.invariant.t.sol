// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {LatchTestBase} from "../utils/LatchTestBase.sol";
import {MockMLDSAVerifier, MockTarget} from "../utils/Mocks.sol";
import {IMLDSA44Verifier} from "../../src/interfaces/IVerifiers.sol";
import {LatchAccount} from "../../src/LatchAccount.sol";
import {LatchAccountBase} from "../../src/LatchAccountBase.sol";
import {LatchAccountFactory} from "../../src/LatchAccountFactory.sol";
import {LatchController} from "../../src/LatchController.sol";
import {LatchControllerFactory} from "../../src/LatchControllerFactory.sol";

/// @dev Two accounts and two controllers that share ONE key (the worst case for replay). The owner signs for A and
///      for controller C1; an attacker replays those signatures on A again, on B, on C2, and on another chain id.
contract NonceHandler is LatchTestBase {
    MockMLDSAVerifier public mock;
    LatchAccount public a;
    LatchAccount public b;
    LatchController public c1;
    LatchController public c2;
    MockTarget public target;
    bytes internal pk;
    uint64 internal constant DEADLINE = 4_000_000_000;

    uint256 public legitA;
    uint256 public legitC1;
    uint256 public replaySuccesses;
    uint256 public nonceWentBack;

    uint256 internal lastNonceA;
    uint256 internal lastNonceC1;
    uint256 internal saltCounter;

    // last signed payloads
    uint256 internal lastArg;
    bytes internal lastAccSig;
    bool internal haveAcc;
    bytes32 internal lastSalt;
    bytes internal lastQueueSig;
    bool internal haveQueue;

    constructor(
        MockMLDSAVerifier mock_,
        LatchAccount a_,
        LatchAccount b_,
        LatchController c1_,
        LatchController c2_,
        MockTarget t_,
        bytes memory pk_
    ) {
        mock = mock_;
        a = a_;
        b = b_;
        c1 = c1_;
        c2 = c2_;
        target = t_;
        pk = pk_;
    }

    function _store(uint256 v) internal view returns (LatchAccountBase.Call[] memory) {
        return one(address(target), 0, abi.encodeCall(MockTarget.store, (v)));
    }

    function _checkMonotonic() internal {
        if (a.nonce() < lastNonceA || c1.nonce() < lastNonceC1) nonceWentBack++;
        lastNonceA = a.nonce();
        lastNonceC1 = c1.nonce();
    }

    // ---- owner
    function ownerExecA(uint256 v) external {
        LatchAccountBase.Call[] memory c = _store(v);
        bytes memory sig = mock.sign(pk, a.executeDigest(c, DEADLINE));
        a.execute(c, DEADLINE, sig);
        legitA++;
        (lastArg, lastAccSig, haveAcc) = (v, sig, true);
        _checkMonotonic();
    }

    function ownerQueueC1(uint256 v) external {
        bytes memory data = abi.encodeCall(MockTarget.store, (v));
        bytes32 salt = bytes32(++saltCounter);
        bytes32 id = c1.hashOp(address(target), 0, data, salt);
        bytes memory sig = mock.sign(pk, c1.opDigest(1, id));
        c1.queue(address(target), 0, data, salt, sig);
        legitC1++;
        (lastArg, lastSalt, lastQueueSig, haveQueue) = (v, salt, sig, true);
        _checkMonotonic();
    }

    // ---- attacker: replays
    function replayOnA() external {
        if (!haveAcc) return;
        try a.execute(_store(lastArg), DEADLINE, lastAccSig) {
            replaySuccesses++;
        } catch {}
        _checkMonotonic();
    }

    function replayOnB() external {
        if (!haveAcc) return;
        try b.execute(_store(lastArg), DEADLINE, lastAccSig) {
            replaySuccesses++;
        } catch {}
    }

    function replayQueueOnC1(bytes32 otherSalt) external {
        if (!haveQueue) return;
        bytes memory data = abi.encodeCall(MockTarget.store, (lastArg));
        // same op again, and the same signature on a different op
        try c1.queue(address(target), 0, data, lastSalt, lastQueueSig) {
            replaySuccesses++;
        } catch {}
        try c1.queue(address(target), 0, data, otherSalt, lastQueueSig) {
            replaySuccesses++;
        } catch {}
        _checkMonotonic();
    }

    function replayQueueOnC2() external {
        if (!haveQueue) return;
        try c2.queue(address(target), 0, abi.encodeCall(MockTarget.store, (lastArg)), lastSalt, lastQueueSig) {
            replaySuccesses++;
        } catch {}
    }

    /// The owner signs for another chain id; the signature is then sent here.
    function crossChain(uint256 v, uint64 otherChain) external {
        otherChain = uint64(bound(otherChain, 1, type(uint64).max));
        if (otherChain == block.chainid) otherChain = otherChain == 1 ? 2 : 1;
        uint256 here = block.chainid;
        bytes32 salt = bytes32(++saltCounter);
        vm.chainId(otherChain);
        bytes memory accSig = mock.sign(pk, a.executeDigest(_store(v), DEADLINE));
        bytes memory qSig = _queueSig(v, salt);
        vm.chainId(here);
        try a.execute(_store(v), DEADLINE, accSig) {
            replaySuccesses++;
        } catch {}
        _tryQueue(v, salt, qSig);
        _checkMonotonic();
    }

    function _queueSig(uint256 v, bytes32 salt) internal view returns (bytes memory) {
        return mock.sign(pk, c1.opDigest(1, c1.hashOp(address(target), 0, abi.encodeCall(MockTarget.store, (v)), salt)));
    }

    function _tryQueue(uint256 v, bytes32 salt, bytes memory sig) internal {
        try c1.queue(address(target), 0, abi.encodeCall(MockTarget.store, (v)), salt, sig) {
            replaySuccesses++;
        } catch {}
    }
}

/// @notice No signature works twice, on another account or controller with the same key, or on another chain;
///         nonces only go up.
contract NonceInvariantTest is LatchTestBase {
    NonceHandler handler;
    LatchAccount a;
    LatchAccount b;
    LatchController c1;
    LatchController c2;

    function setUp() public {
        vm.warp(1_700_000_000);
        MockMLDSAVerifier mock = new MockMLDSAVerifier();
        LatchAccountFactory af = new LatchAccountFactory(IMLDSA44Verifier(address(mock)));
        LatchControllerFactory cf = new LatchControllerFactory(IMLDSA44Verifier(address(mock)));
        bytes memory pk = fakePk(7);
        a = LatchAccount(payable(af.create(pk, address(0), 0, 0, bytes32(uint256(1)))));
        b = LatchAccount(payable(af.create(pk, address(0), 0, 0, bytes32(uint256(2)))));
        c1 = LatchController(payable(cf.create(pk, 1 days, bytes32(uint256(1)))));
        c2 = LatchController(payable(cf.create(pk, 1 days, bytes32(uint256(2)))));
        handler = new NonceHandler(mock, a, b, c1, c2, new MockTarget(), pk);
        targetContract(address(handler));
    }

    function invariant_noReplayAnywhere() public view {
        assertEq(handler.replaySuccesses(), 0);
    }

    function invariant_noncesCountOwnerActionsOnly() public view {
        assertEq(a.nonce(), handler.legitA());
        assertEq(b.nonce(), 0);
        assertEq(c1.nonce(), handler.legitC1());
        assertEq(c2.nonce(), 0);
    }

    function invariant_noncesNeverGoBack() public view {
        assertEq(handler.nonceWentBack(), 0);
    }
}
