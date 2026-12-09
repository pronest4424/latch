// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IMLDSA44Verifier, ISLHDSAVerifier} from "./interfaces/IVerifiers.sol";
import {LatchHybridAccount} from "./LatchHybridAccount.sol";
import {MinimalProxy} from "./utils/MinimalProxy.sol";

/// @title LatchHybridFactory
/// @notice Deploys `LatchHybridAccount` proxies with CREATE2; the salt binds both keys and every setup parameter.
contract LatchHybridFactory {
    address public immutable implementation;
    IMLDSA44Verifier public immutable mldsaVerifier;
    ISLHDSAVerifier public immutable slhVerifier;

    mapping(address => bool) public isDeployed;

    event HybridAccountCreated(
        address indexed account,
        bytes32 indexed keyHash,
        bytes32 indexed slhPk,
        address guardian,
        uint64 recoveryDelay,
        uint256 dailyLimit,
        bytes32 salt
    );

    constructor(IMLDSA44Verifier mldsaVerifier_, ISLHDSAVerifier slhVerifier_) {
        mldsaVerifier = mldsaVerifier_;
        slhVerifier = slhVerifier_;
        implementation = address(new LatchHybridAccount(mldsaVerifier_, slhVerifier_));
    }

    /// @notice CREATE2 salt = keccak256(abi.encode(keccak256(mldsaPk), slhPk, guardian, recoveryDelay, dailyLimit, salt)).
    function deploymentSalt(
        bytes32 keyHash,
        bytes32 slhPk,
        address guardian,
        uint64 recoveryDelay,
        uint256 dailyLimit,
        bytes32 salt
    ) public pure returns (bytes32) {
        return keccak256(abi.encode(keyHash, slhPk, guardian, recoveryDelay, dailyLimit, salt));
    }

    function predict(
        bytes calldata mldsaPk,
        bytes32 slhPk,
        address guardian,
        uint64 recoveryDelay,
        uint256 dailyLimit,
        bytes32 salt
    ) external view returns (address) {
        return MinimalProxy.predict(
            implementation,
            deploymentSalt(keccak256(mldsaPk), slhPk, guardian, recoveryDelay, dailyLimit, salt),
            address(this)
        );
    }

    /// @notice Deploy and initialize the account, or return it if it already exists (idempotent).
    function create(
        bytes calldata mldsaPk,
        bytes32 slhPk,
        address guardian,
        uint64 recoveryDelay,
        uint256 dailyLimit,
        bytes32 salt
    ) external returns (address account) {
        bytes32 keyHash = keccak256(mldsaPk);
        bytes32 s = deploymentSalt(keyHash, slhPk, guardian, recoveryDelay, dailyLimit, salt);
        account = MinimalProxy.predict(implementation, s, address(this));
        if (account.code.length != 0) return account;
        MinimalProxy.deploy(implementation, s);
        LatchHybridAccount(payable(account)).initialize(mldsaPk, slhPk, guardian, recoveryDelay, dailyLimit);
        isDeployed[account] = true;
        emit HybridAccountCreated(account, keyHash, slhPk, guardian, recoveryDelay, dailyLimit, salt);
    }
}
