// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {LatchTestBase} from "./utils/LatchTestBase.sol";
import {MockPausable, MockSafe} from "./utils/Mocks.sol";
import {MLDSA44Verifier} from "../src/verifiers/MLDSA44Verifier.sol";
import {IMLDSA44Verifier} from "../src/interfaces/IVerifiers.sol";
import {LatchController} from "../src/LatchController.sol";
import {LatchControllerV2} from "../src/LatchControllerV2.sol";
import {LatchSafeGuard} from "../src/LatchSafeGuard.sol";
import {Operation} from "../src/interfaces/ISafe.sol";

/// @notice Break-glass pause and the Safe guard with the real ML-DSA-44 verifier and signatures made by
///         noble post-quantum (test/fixtures/scenarios.json, keys `breakGlass` and `safeGuard`, written by
///         test/fixtures/gen.mjs). Contracts sit at the fixed addresses the fixtures were signed for (chain 31337).
///         Gas numbers: forge test --mc E2EV2 -vv
contract E2EV2Test is LatchTestBase {
    MLDSA44Verifier verifier;
    string sc;

    function setUp() public {
        verifier = new MLDSA44Verifier();
        sc = vm.readFile("test/fixtures/scenarios.json");
        vm.warp(1_800_000_000);
    }

    function _b(string memory key) internal view returns (bytes memory) {
        return vm.parseJsonBytes(sc, key);
    }

    function _h(string memory key) internal view returns (bytes32) {
        return vm.parseJsonBytes32(sc, key);
    }

    function _a(string memory key) internal view returns (address) {
        return vm.parseJsonAddress(sc, key);
    }

    // ------------------------------------------------------------------ break-glass pause

    function test_breakGlass_realSignatures() public {
        address at = _a(".breakGlass.controller");
        LatchControllerV2 impl = new LatchControllerV2(IMLDSA44Verifier(address(verifier)));
        vm.etch(at, proxyRuntime(address(impl)));
        LatchControllerV2 ctl = LatchControllerV2(payable(at));
        ctl.initialize(_b(".breakGlass.hotPk"), 1 hours);

        // the pausable target, with the controller as its pauser
        address p = _a(".breakGlass.pausable");
        MockPausable src = new MockPausable(at);
        vm.etch(p, address(src).code);
        vm.store(p, bytes32(0), vm.load(address(src), bytes32(0)));
        MockPausable target = MockPausable(p);
        assertEq(target.pauser(), at);

        // 1. queue setColdKey with the hot key, wait, execute
        bytes memory data = _b(".breakGlass.setCold.data");
        bytes32 salt = _h(".breakGlass.setCold.salt");
        assertEq(ctl.opDigest(1, _h(".breakGlass.setCold.opId")), _h(".breakGlass.setCold.digest"));
        ctl.queue(at, 0, data, salt, _b(".breakGlass.setCold.sig"));
        vm.warp(block.timestamp + 1 hours);
        ctl.execute(at, 0, data, salt);
        assertEq(ctl.coldKeyHash(), keccak256(_b(".breakGlass.coldPk")));

        // 2. the digest matches the off-chain one
        assertEq(ctl.breakGlassDigest(p), _h(".breakGlass.pause.digest"));

        // 3. the hot key cannot pause
        bytes memory hotSig = _b(".breakGlass.pause.hotSig");
        vm.expectRevert(LatchController.InvalidSignature.selector);
        ctl.breakGlassPause(p, hotSig);

        // 4. a tampered cold signature cannot pause
        bytes memory coldSig = _b(".breakGlass.pause.coldSig");
        bytes memory bad = bytes.concat(coldSig);
        bad[7] = bytes1(uint8(bad[7]) ^ 1);
        vm.expectRevert(LatchController.InvalidSignature.selector);
        ctl.breakGlassPause(p, bad);

        // 5. the cold key pauses, in the same block, from any sender
        uint256 g = gasleft();
        vm.prank(makeAddr("watcher"));
        ctl.breakGlassPause(p, coldSig);
        emit log_named_uint("LatchControllerV2.breakGlassPause", g - gasleft());
        assertTrue(target.paused());
        assertEq(ctl.breakGlassNonce(), 1);
        assertEq(ctl.nonce(), 1);

        // 6. and only once
        vm.expectRevert(LatchController.InvalidSignature.selector);
        ctl.breakGlassPause(p, coldSig);
    }

    // ------------------------------------------------------------------ Safe guard

    function test_safeGuard_realSignatures() public {
        address safeAt = _a(".safeGuard.safe");
        address guardAt = _a(".safeGuard.guard");
        address executor = _a(".safeGuard.executor");
        address to = _a(".safeGuard.to");
        uint256 value = vm.parseJsonUint(sc, ".safeGuard.value");

        vm.etch(safeAt, address(new MockSafe()).code);
        MockSafe safe = MockSafe(payable(safeAt));
        deployCodeTo(
            "LatchSafeGuard.sol:LatchSafeGuard", abi.encode(address(verifier), safeAt, _b(".safeGuard.pk")), guardAt
        );
        LatchSafeGuard guard = LatchSafeGuard(guardAt);
        assertEq(guard.safe(), safeAt);
        assertTrue(guard.supportsInterface(0xe6d7a83a));
        safe.setGuard(guardAt);
        vm.deal(safeAt, 5 ether);

        bytes32 safeTxHash = safe.getTransactionHash(to, value, "", Operation.Call, 0, 0, 0, address(0), address(0), 0);
        assertEq(safeTxHash, _h(".safeGuard.safeTxHash"));
        assertEq(guard.digestFor(safeTxHash, executor, 0), _h(".safeGuard.digest"));

        bytes memory sig = _b(".safeGuard.sig");
        bytes memory owners = new bytes(65);

        // tampered co-signature: refused, nothing moves
        bytes memory bad = bytes.concat(sig);
        bad[1000] = bytes1(uint8(bad[1000]) ^ 1);
        vm.prank(executor);
        vm.expectRevert(LatchSafeGuard.CoSignatureInvalid.selector);
        safe.execTransaction(to, value, "", bytes.concat(owners, abi.encode(bad)));

        // a different submitter cannot use the executor's co-signature
        vm.prank(makeAddr("front-runner"));
        vm.expectRevert(LatchSafeGuard.CoSignatureInvalid.selector);
        safe.execTransaction(to, value, "", bytes.concat(owners, abi.encode(sig)));

        // the real co-signature, from the executor: the transfer goes through
        uint256 before = to.balance;
        uint256 g = gasleft();
        vm.prank(executor);
        assertTrue(safe.execTransaction(to, value, "", bytes.concat(owners, abi.encode(sig))));
        emit log_named_uint("Safe execTransaction with LatchSafeGuard", g - gasleft());
        assertEq(to.balance, before + value);
        assertTrue(guard.isUsed(_h(".safeGuard.digest")));
    }
}
