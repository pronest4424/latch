// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IMLDSA44Verifier} from "./interfaces/IVerifiers.sol";
import {LatchController} from "./LatchController.sol";
import {MinimalProxy} from "./utils/MinimalProxy.sol";

/// @title LatchControllerFactory
/// @notice Deploys `LatchController` proxies with CREATE2; the salt binds the key hash and the delay.
contract LatchControllerFactory {
    address public immutable implementation;
    IMLDSA44Verifier public immutable mldsaVerifier;

    mapping(address => bool) public isDeployed;

    event ControllerCreated(address indexed controller, bytes32 indexed keyHash, uint64 delay, bytes32 salt);

    constructor(IMLDSA44Verifier mldsaVerifier_) {
        mldsaVerifier = mldsaVerifier_;
        implementation = address(new LatchController(mldsaVerifier_));
    }

    /// @notice CREATE2 salt = keccak256(abi.encode(keccak256(pk), delay, salt)).
    function deploymentSalt(bytes32 keyHash, uint64 delay, bytes32 salt) public pure returns (bytes32) {
        return keccak256(abi.encode(keyHash, delay, salt));
    }

    function predict(bytes calldata pk, uint64 delay, bytes32 salt) external view returns (address) {
        return MinimalProxy.predict(implementation, deploymentSalt(keccak256(pk), delay, salt), address(this));
    }

    /// @notice Deploy and initialize the controller, or return it if it already exists (idempotent).
    function create(bytes calldata pk, uint64 delay, bytes32 salt) external returns (address controller) {
        bytes32 keyHash = keccak256(pk);
        bytes32 s = deploymentSalt(keyHash, delay, salt);
        controller = MinimalProxy.predict(implementation, s, address(this));
        if (controller.code.length != 0) return controller;
        MinimalProxy.deploy(implementation, s);
        LatchController(payable(controller)).initialize(pk, delay);
        isDeployed[controller] = true;
        emit ControllerCreated(controller, keyHash, delay, salt);
    }
}
