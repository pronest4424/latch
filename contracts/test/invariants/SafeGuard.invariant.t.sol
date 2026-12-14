// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {LatchTestBase} from "../utils/LatchTestBase.sol";
import {MockMLDSAVerifierFullSig, MockSafe} from "../utils/Mocks.sol";
import {IMLDSA44Verifier} from "../../src/interfaces/IVerifiers.sol";
import {LatchSafeGuard} from "../../src/LatchSafeGuard.sol";
import {Operation} from "../../src/interfaces/ISafe.sol";

/// @dev The guard key holder co-signs some transfers; everyone else tries to get a Safe transaction through with
///      no co-signature, a made-up one, a used one, one made for another executor or for another transaction.
contract SafeGuardHandler is LatchTestBase {
    MockMLDSAVerifierFullSig public mock;
    MockSafe public safe;
    LatchSafeGuard public guard;
    bytes internal pk;
    address internal recipient = makeAddr("recipient");
    address[3] internal executors = [makeAddr("e0"), makeAddr("e1"), makeAddr("e2")];

    uint256 public legit;
    uint256 public legitOut;
    uint256 public bypasses;

    bytes internal lastCoSig;
    uint256 internal lastAmount;

    constructor(MockMLDSAVerifierFullSig m, MockSafe s, LatchSafeGuard g, bytes memory pk_) {
        (mock, safe, guard, pk) = (m, s, g, pk_);
    }

    function _coSig(uint256 amount, address executor) internal view returns (bytes memory) {
        uint256 n = safe.nonce();
        bytes32 h = safe.getTransactionHash(recipient, amount, "", Operation.Call, 0, 0, 0, address(0), address(0), n);
        return mock.sign(pk, guard.digestFor(h, executor, n));
    }

    function _sigs(bytes memory coSig) internal pure returns (bytes memory) {
        return coSig.length == 0 ? new bytes(65) : bytes.concat(new bytes(65), abi.encode(coSig));
    }

    function _try(address executor, uint256 amount, bytes memory signatures) internal returns (bool ok) {
        vm.prank(executor);
        try safe.execTransaction(recipient, amount, "", signatures) returns (bool s) {
            ok = s;
        } catch {}
    }

    // ---- the co-signer
    function coSigned(uint256 amount, uint256 e) external {
        amount = bound(amount, 0, 0.01 ether);
        address ex = executors[e % 3];
        bytes memory c = _coSig(amount, ex);
        vm.prank(ex);
        safe.execTransaction(recipient, amount, "", _sigs(c));
        legit++;
        legitOut += amount;
        (lastCoSig, lastAmount) = (c, amount);
    }

    // ---- everyone else
    function noCoSig(uint256 amount, uint256 e) external {
        if (_try(executors[e % 3], bound(amount, 0, 0.01 ether), _sigs(""))) bypasses++;
    }

    function madeUpCoSig(uint256 amount, uint256 e, bytes32 junk, uint16 len) external {
        bytes memory c = new bytes(bound(len, 0, 3000));
        if (c.length >= 32) assembly { mstore(add(c, 0x20), junk) }
        if (_try(executors[e % 3], bound(amount, 0, 0.01 ether), _sigs(c))) bypasses++;
    }

    function reuseLast(uint256 e) external {
        if (lastCoSig.length == 0) return;
        if (_try(executors[e % 3], lastAmount, _sigs(lastCoSig))) bypasses++;
    }

    function otherExecutor(uint256 amount, uint256 e) external {
        amount = bound(amount, 0, 0.01 ether);
        bytes memory c = _coSig(amount, executors[e % 3]);
        if (_try(executors[(e % 3 + 1) % 3], amount, _sigs(c))) bypasses++;
    }

    function otherTransaction(uint256 amount, uint256 e) external {
        amount = bound(amount, 0, 0.01 ether);
        address ex = executors[e % 3];
        bytes memory c = _coSig(amount, ex);
        if (_try(ex, amount + 1, _sigs(c))) bypasses++;
    }

    function trailingJunk(uint256 amount, uint256 e) external {
        // a valid co-signature followed by extra bytes: the guard reads the suffix at a fixed place, so this fails
        amount = bound(amount, 0, 0.01 ether);
        address ex = executors[e % 3];
        bytes memory s = bytes.concat(_sigs(_coSig(amount, ex)), hex"00");
        if (_try(ex, amount, s)) bypasses++;
    }
}

/// @notice With LatchSafeGuard installed, no Safe transaction runs without a fresh, valid ML-DSA-44 co-signature
///         made for that transaction, that nonce and that executor.
contract SafeGuardInvariantTest is LatchTestBase {
    SafeGuardHandler handler;
    MockSafe safe;
    address recipient = makeAddr("recipient");

    function setUp() public {
        MockMLDSAVerifierFullSig mock = new MockMLDSAVerifierFullSig();
        safe = new MockSafe();
        bytes memory pk = fakePk(42);
        LatchSafeGuard guard = new LatchSafeGuard(IMLDSA44Verifier(address(mock)), address(safe), pk);
        safe.setGuard(address(guard));
        vm.deal(address(safe), 10 ether);
        handler = new SafeGuardHandler(mock, safe, guard, pk);
        targetContract(address(handler));
    }

    function invariant_noBypass() public view {
        assertEq(handler.bypasses(), 0);
    }

    function invariant_onlyCoSignedTransactionsRan() public view {
        assertEq(safe.nonce(), handler.legit());
        assertEq(address(safe).balance, 10 ether - handler.legitOut());
        assertEq(recipient.balance, handler.legitOut());
    }
}
