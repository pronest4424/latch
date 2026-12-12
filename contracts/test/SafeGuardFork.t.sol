// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {LatchTestBase} from "./utils/LatchTestBase.sol";
import {IMLDSA44Verifier} from "../src/interfaces/IVerifiers.sol";
import {LatchSafeGuard} from "../src/LatchSafeGuard.sol";
import {Operation} from "../src/interfaces/ISafe.sol";

/// @dev The parts of Safe v1.4.1 (and SafeProxyFactory) this test drives.
interface ISafe141 {
    function setup(
        address[] calldata owners,
        uint256 threshold,
        address to,
        bytes calldata data,
        address fallbackHandler,
        address paymentToken,
        uint256 payment,
        address payable paymentReceiver
    ) external;

    function execTransaction(
        address to,
        uint256 value,
        bytes calldata data,
        Operation operation,
        uint256 safeTxGas,
        uint256 baseGas,
        uint256 gasPrice,
        address gasToken,
        address payable refundReceiver,
        bytes memory signatures
    ) external payable returns (bool success);

    function getTransactionHash(
        address to,
        uint256 value,
        bytes calldata data,
        Operation operation,
        uint256 safeTxGas,
        uint256 baseGas,
        uint256 gasPrice,
        address gasToken,
        address refundReceiver,
        uint256 _nonce
    ) external view returns (bytes32);

    function nonce() external view returns (uint256);
    function getStorageAt(uint256 offset, uint256 length) external view returns (bytes memory);
}

interface ISafeProxyFactory {
    function createProxyWithNonce(address singleton, bytes memory initializer, uint256 saltNonce)
        external
        returns (address proxy);
}

/// @notice LatchSafeGuard on the real Safe v1.4.1 contracts already deployed on Robinhood Chain testnet, with the
///         Latch MLDSA44Verifier deployed there and a real ML-DSA-44 co-signature (scenarios.json `safeFork`). Shows
///         that Safe accepts the guard in `setGuard` and that its own signature check is not disturbed by the
///         co-signature appended to `signatures`.
///         Needs network access: LATCH_TESTNET_RPC=https://rpc.testnet.chain.robinhood.com forge test --mc SafeGuardFork -vv
///         Skipped when LATCH_TESTNET_RPC is not set.
contract SafeGuardForkTest is LatchTestBase {
    // canonical Safe v1.4.1 deployments (same address on every chain)
    address constant SAFE_SINGLETON = 0x41675C099F32341bf84BFc5382aF534df5C7461a;
    address constant SAFE_PROXY_FACTORY = 0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67;
    bytes32 constant GUARD_SLOT = keccak256("guard_manager.guard.address");

    string sc;

    function setUp() public {
        string memory rpc = vm.envOr("LATCH_TESTNET_RPC", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true, "set LATCH_TESTNET_RPC to run the Safe fork test");
            return;
        }
        vm.createSelectFork(rpc);
        sc = vm.readFile("test/fixtures/scenarios.json");
    }

    function _ownerSig(uint256 pk_, bytes32 h) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk_, h);
        return abi.encodePacked(r, s, v);
    }

    ISafe141 safe;
    address guardAt;
    address executor;
    uint256 ownerPk;

    /// @dev Owner-signed execTransaction (plus `extra` after the owner signature), sent by the executor.
    function _exec(address to, uint256 value, bytes memory data, bytes memory extra) internal returns (bool) {
        uint256 n = safe.nonce();
        bytes32 h = safe.getTransactionHash(to, value, data, Operation.Call, 0, 0, 0, address(0), address(0), n);
        bytes memory sigs = bytes.concat(_ownerSig(ownerPk, h), extra);
        vm.prank(executor);
        return safe.execTransaction(to, value, data, Operation.Call, 0, 0, 0, address(0), payable(address(0)), sigs);
    }

    function _placeSafeAndGuard() internal {
        address safeAt = vm.parseJsonAddress(sc, ".safeFork.safe");
        guardAt = vm.parseJsonAddress(sc, ".safeFork.guard");
        executor = vm.parseJsonAddress(sc, ".safeFork.executor");
        address verifier = vm.parseJsonAddress(vm.readFile("deployments/46630.json"), ".MLDSA44Verifier");
        assertGt(verifier.code.length, 0);

        // A real Safe proxy (code from the real factory) at the address the co-signature was made for.
        address tmp = ISafeProxyFactory(SAFE_PROXY_FACTORY).createProxyWithNonce(SAFE_SINGLETON, "", 4242);
        vm.etch(safeAt, tmp.code);
        vm.store(safeAt, bytes32(0), bytes32(uint256(uint160(SAFE_SINGLETON))));
        safe = ISafe141(safeAt);
        address owner;
        (owner, ownerPk) = makeAddrAndKey("safe-owner");
        address[] memory owners = new address[](1);
        owners[0] = owner;
        safe.setup(owners, 1, address(0), "", address(0), address(0), 0, payable(address(0)));
        vm.deal(safeAt, 3 ether);

        // The guard, bound to that Safe, using the Latch verifier already deployed on testnet.
        deployCodeTo(
            "LatchSafeGuard.sol:LatchSafeGuard",
            abi.encode(verifier, safeAt, vm.parseJsonBytes(sc, ".safeFork.pk")),
            guardAt
        );
    }

    function test_realSafe141_withLatchGuard() public {
        assertEq(block.chainid, vm.parseJsonUint(sc, ".safeFork.chainId"));
        _placeSafeAndGuard();
        address to = vm.parseJsonAddress(sc, ".safeFork.to");
        uint256 value = vm.parseJsonUint(sc, ".safeFork.value");

        // nonce 0: the owner installs the guard (Safe checks ERC-165 0xe6d7a83a here)
        assertTrue(_exec(address(safe), 0, abi.encodeWithSignature("setGuard(address)", guardAt), ""));
        assertEq(abi.decode(safe.getStorageAt(uint256(GUARD_SLOT), 1), (address)), guardAt);

        // nonce 1: the transfer the ML-DSA key co-signed
        bytes32 h1 = safe.getTransactionHash(to, value, "", Operation.Call, 0, 0, 0, address(0), address(0), 1);
        assertEq(h1, vm.parseJsonBytes32(sc, ".safeFork.safeTxHash"));
        assertEq(LatchSafeGuard(guardAt).digestFor(h1, executor, 1), vm.parseJsonBytes32(sc, ".safeFork.digest"));
        bytes memory coSig = vm.parseJsonBytes(sc, ".safeFork.sig");

        // owner signature alone: refused by the guard
        vm.expectRevert(LatchSafeGuard.CoSignatureMissing.selector);
        this.execExternal(to, value, "");

        // tampered co-signature: refused
        bytes memory bad = bytes.concat(coSig);
        bad[2000] = bytes1(uint8(bad[2000]) ^ 1);
        vm.expectRevert(LatchSafeGuard.CoSignatureInvalid.selector);
        this.execExternal(to, value, abi.encode(bad));

        // owner signature + real ML-DSA-44 co-signature: Safe's own check passes, the guard passes, ETH moves
        uint256 before = to.balance;
        uint256 g = gasleft();
        assertTrue(_exec(to, value, "", abi.encode(coSig)));
        emit log_named_uint("gas, Safe v1.4.1 execTransaction with LatchSafeGuard", g - gasleft());
        assertEq(to.balance, before + value);
        assertEq(safe.nonce(), 2);
    }

    /// @dev External wrapper so vm.expectRevert sees the whole exec as one call.
    function execExternal(address to, uint256 value, bytes memory extra) external returns (bool) {
        return _exec(to, value, "", extra);
    }
}
