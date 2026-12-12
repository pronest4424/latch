// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {LatchControllerV2} from "../src/LatchControllerV2.sol";
import {LatchControllerV2Factory} from "../src/LatchControllerV2Factory.sol";
import {LatchSafeGuard} from "../src/LatchSafeGuard.sol";
import {IMLDSA44Verifier} from "../src/interfaces/IVerifiers.sol";
import {Operation} from "../src/interfaces/ISafe.sol";

/// @notice A contract with a `pause()` that only its pauser (the demo controller) may call; the break-glass target.
contract DemoPausable {
    address public immutable pauser;
    bool public paused;

    event Paused(address indexed by);

    constructor(address pauser_) {
        pauser = pauser_;
    }

    function pause() external {
        require(msg.sender == pauser, "not pauser");
        require(!paused, "already paused");
        paused = true;
        emit Paused(msg.sender);
    }
}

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

    function nonce() external view returns (uint256);
}

interface ISafeProxyFactory {
    function createProxyWithNonce(address singleton, bytes memory initializer, uint256 saltNonce)
        external
        returns (address proxy);
}

/// @notice End-to-end run of the v2 contracts on a live chain, in three phases (the controller delay sits between
///         `act` and `finish`). ML-DSA-44 public keys and signatures come from scripts/e2e-v2.ts, which writes
///         deployments/e2e-v2-<chainid>.inputs.json; this script writes deployments/e2e-v2-<chainid>.state.json.
///         The sender is both the relayer and the single owner of a fresh Safe v1.4.1.
///   forge script script/E2EV2.s.sol --sig "setup()"  --rpc-url $RPC --keystore <ks> --password-file <pw> --sender <addr> --broadcast
///   npx tsx scripts/e2e-v2.ts sign
///   forge script script/E2EV2.s.sol --sig "act()"    ... --broadcast
///   (wait for the controller delay, 1 hour)
///   forge script script/E2EV2.s.sol --sig "finish()" ... --broadcast
///   npx tsx scripts/e2e-v2.ts record
contract E2EV2 is Script {
    address constant SAFE_SINGLETON = 0x41675C099F32341bf84BFc5382aF534df5C7461a; // Safe v1.4.1
    address constant SAFE_PROXY_FACTORY = 0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67;
    uint64 constant DELAY = 1 hours;
    uint256 constant SAFE_FUNDING = 0.0002 ether;
    uint256 constant SAFE_TRANSFER = 0.0001 ether;

    function _path(string memory kind) internal view returns (string memory) {
        return string.concat("deployments/e2e-v2-", vm.toString(block.chainid), ".", kind, ".json");
    }

    function _in() internal view returns (string memory) {
        return vm.readFile(_path("inputs"));
    }

    function _state() internal view returns (string memory) {
        return vm.readFile(_path("state"));
    }

    /// @dev Owner signature of type "approved by msg.sender" (v = 1): valid when the owner itself executes.
    function _ownerSig(address owner) internal pure returns (bytes memory) {
        return abi.encodePacked(bytes32(uint256(uint160(owner))), bytes32(0), uint8(1));
    }

    /// @dev Plain call through a Safe with the given signatures (no gas refund fields).
    function _execSafe(address safe, address to, uint256 value, bytes memory data, bytes memory sigs) internal {
        ISafe141(safe).execTransaction(
            to, value, data, Operation.Call, 0, 0, 0, address(0), payable(address(0)), sigs
        );
    }

    function _newSafe(address owner) internal returns (address) {
        address[] memory owners = new address[](1);
        owners[0] = owner;
        bytes memory init = abi.encodeCall(
            ISafe141.setup, (owners, 1, address(0), "", address(0), address(0), 0, payable(address(0)))
        );
        return ISafeProxyFactory(SAFE_PROXY_FACTORY).createProxyWithNonce(
            SAFE_SINGLETON, init, uint256(keccak256(abi.encode("latch-e2e-v2", block.chainid, owner)))
        );
    }

    function setup() external {
        string memory inputs = _in();
        bytes memory hotPk = vm.parseJsonBytes(inputs, ".hotPk");
        bytes32 salt = vm.parseJsonBytes32(inputs, ".controllerSalt");
        string memory v2 = vm.readFile(string.concat("deployments/", vm.toString(block.chainid), "-v2.json"));
        LatchControllerV2Factory factory = LatchControllerV2Factory(vm.parseJsonAddress(v2, ".LatchControllerV2Factory"));
        address predicted = factory.predict(hotPk, DELAY, salt);

        vm.startBroadcast();
        DemoPausable pausable = new DemoPausable(predicted);
        address controller = factory.create(hotPk, DELAY, salt);
        address safe = _newSafe(msg.sender);
        (bool funded,) = safe.call{value: SAFE_FUNDING}("");
        require(funded, "fund safe");
        LatchSafeGuard guard = new LatchSafeGuard(
            IMLDSA44Verifier(vm.parseJsonAddress(v2, ".MLDSA44Verifier")), safe, vm.parseJsonBytes(inputs, ".guardPk")
        );
        // Safe nonce 0: install the guard (no guard yet, so only the owner signs)
        _execSafe(safe, safe, 0, abi.encodeWithSignature("setGuard(address)", address(guard)), _ownerSig(msg.sender));
        vm.stopBroadcast();

        require(controller == predicted, "controller address");
        string memory k = "state";
        vm.serializeAddress(k, "relayer", msg.sender);
        vm.serializeAddress(k, "controller", controller);
        vm.serializeAddress(k, "pausable", address(pausable));
        vm.serializeAddress(k, "safe", safe);
        string memory out = vm.serializeAddress(k, "guard", address(guard));
        vm.writeJson(out, _path("state"));
        console2.log("controller", controller);
        console2.log("pausable  ", address(pausable));
        console2.log("safe      ", safe);
        console2.log("guard     ", address(guard));
    }

    function act() external {
        string memory inputs = _in();
        string memory st = _state();
        LatchControllerV2 ctl = LatchControllerV2(payable(vm.parseJsonAddress(st, ".controller")));
        ISafe141 safe = ISafe141(vm.parseJsonAddress(st, ".safe"));
        address me = msg.sender;
        bytes memory data = abi.encodeCall(LatchControllerV2.setColdKey, (vm.parseJsonBytes(inputs, ".coldPk")));
        bytes32 salt = vm.parseJsonBytes32(inputs, ".coldKeySalt");
        require(ctl.opDigest(1, ctl.hashOp(address(ctl), 0, data, salt)) == vm.parseJsonBytes32(inputs, ".queueDigest"), "queue digest");
        require(safe.nonce() == 1, "safe nonce");

        vm.startBroadcast();
        ctl.queue(address(ctl), 0, data, salt, vm.parseJsonBytes(inputs, ".queueSig"));
        // Safe nonce 1: a transfer that needs the owner AND the ML-DSA-44 co-signature
        _execSafe(
            address(safe),
            me,
            SAFE_TRANSFER,
            "",
            bytes.concat(_ownerSig(me), abi.encode(vm.parseJsonBytes(inputs, ".guardSig")))
        );
        vm.stopBroadcast();
    }

    function finish() external {
        string memory inputs = _in();
        string memory st = _state();
        LatchControllerV2 ctl = LatchControllerV2(payable(vm.parseJsonAddress(st, ".controller")));
        address pausable = vm.parseJsonAddress(st, ".pausable");
        bytes memory data = abi.encodeCall(LatchControllerV2.setColdKey, (vm.parseJsonBytes(inputs, ".coldPk")));
        bytes32 salt = vm.parseJsonBytes32(inputs, ".coldKeySalt");
        require(ctl.breakGlassDigest(pausable) == vm.parseJsonBytes32(inputs, ".pauseDigest"), "pause digest");

        vm.startBroadcast();
        ctl.execute(address(ctl), 0, data, salt);
        ctl.breakGlassPause(pausable, vm.parseJsonBytes(inputs, ".pauseSig"));
        vm.stopBroadcast();

        require(DemoPausable(pausable).paused(), "not paused");
    }
}
