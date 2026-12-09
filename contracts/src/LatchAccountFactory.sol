// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IMLDSA44Verifier} from "./interfaces/IVerifiers.sol";
import {LatchAccount} from "./LatchAccount.sol";
import {MinimalProxy} from "./utils/MinimalProxy.sol";

/// @title LatchAccountFactory
/// @notice Deploys `LatchAccount` proxies with CREATE2. The CREATE2 salt mixes in the key hash and every setup
///         parameter, so a predicted address can only ever hold an account with that key and that setup.
contract LatchAccountFactory {
    /// @notice The locked `LatchAccount` implementation behind every proxy.
    address public immutable implementation;
    IMLDSA44Verifier public immutable mldsaVerifier;

    /// @notice True for every account this factory created.
    mapping(address => bool) public isDeployed;

    event AccountCreated(
        address indexed account,
        bytes32 indexed keyHash,
        address indexed guardian,
        uint64 recoveryDelay,
        uint256 dailyLimit,
        bytes32 salt
    );

    constructor(IMLDSA44Verifier mldsaVerifier_) {
        mldsaVerifier = mldsaVerifier_;
        implementation = address(new LatchAccount(mldsaVerifier_));
    }

    /// @notice CREATE2 salt = keccak256(abi.encode(keccak256(pk), guardian, recoveryDelay, dailyLimit, salt)).
    function deploymentSalt(bytes32 keyHash, address guardian, uint64 recoveryDelay, uint256 dailyLimit, bytes32 salt)
        public
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode(keyHash, guardian, recoveryDelay, dailyLimit, salt));
    }

    function predict(bytes calldata pk, address guardian, uint64 recoveryDelay, uint256 dailyLimit, bytes32 salt)
        external
        view
        returns (address)
    {
        return MinimalProxy.predict(
            implementation, deploymentSalt(keccak256(pk), guardian, recoveryDelay, dailyLimit, salt), address(this)
        );
    }

    /// @notice Deploy and initialize the account, or return it if it already exists (idempotent).
    function create(bytes calldata pk, address guardian, uint64 recoveryDelay, uint256 dailyLimit, bytes32 salt)
        external
        returns (address account)
    {
        bytes32 keyHash = keccak256(pk);
        bytes32 s = deploymentSalt(keyHash, guardian, recoveryDelay, dailyLimit, salt);
        account = MinimalProxy.predict(implementation, s, address(this));
        if (account.code.length != 0) return account;
        MinimalProxy.deploy(implementation, s);
        LatchAccount(payable(account)).initialize(pk, guardian, recoveryDelay, dailyLimit);
        isDeployed[account] = true;
        emit AccountCreated(account, keyHash, guardian, recoveryDelay, dailyLimit, salt);
    }
}
