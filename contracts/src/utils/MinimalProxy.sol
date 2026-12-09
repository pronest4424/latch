// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title MinimalProxy
/// @notice CREATE2 deployment and address prediction of ERC-1167 minimal proxies.
library MinimalProxy {
    error ProxyDeployFailed();

    /// @notice The ERC-1167 creation code for a proxy that delegates every call to `impl`.
    function initCode(address impl) internal pure returns (bytes memory) {
        return
            abi.encodePacked(hex"3d602d80600a3d3981f3363d3d373d3d3d363d73", impl, hex"5af43d82803e903d91602b57fd5bf3");
    }

    function deploy(address impl, bytes32 salt) internal returns (address instance) {
        bytes memory code = initCode(impl);
        assembly {
            instance := create2(0, add(code, 0x20), mload(code), salt)
        }
        if (instance == address(0)) revert ProxyDeployFailed();
    }

    function predict(address impl, bytes32 salt, address deployer) internal pure returns (address) {
        bytes32 h = keccak256(abi.encodePacked(bytes1(0xff), deployer, salt, keccak256(initCode(impl))));
        return address(uint160(uint256(h)));
    }
}
