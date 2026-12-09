// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {LatchAccountBase} from "../../src/LatchAccountBase.sol";

abstract contract LatchTestBase is Test {
    /// @dev ERC-1167 runtime code delegating to `impl` (used with vm.etch to place proxies at fixed addresses).
    function proxyRuntime(address impl) internal pure returns (bytes memory) {
        return abi.encodePacked(hex"363d3d373d3d3d363d73", impl, hex"5af43d82803e903d91602b57fd5bf3");
    }

    function fakePk(uint256 seed) internal pure returns (bytes memory pk) {
        pk = new bytes(1312);
        for (uint256 i; i < 1312; i += 32) {
            bytes32 w = keccak256(abi.encode(seed, i));
            assembly {
                mstore(add(add(pk, 0x20), i), w)
            }
        }
    }

    function one(address target, uint256 value, bytes memory data)
        internal
        pure
        returns (LatchAccountBase.Call[] memory calls)
    {
        calls = new LatchAccountBase.Call[](1);
        calls[0] = LatchAccountBase.Call(target, value, data);
    }

    function two(address t0, uint256 v0, bytes memory d0, address t1, uint256 v1, bytes memory d1)
        internal
        pure
        returns (LatchAccountBase.Call[] memory calls)
    {
        calls = new LatchAccountBase.Call[](2);
        calls[0] = LatchAccountBase.Call(t0, v0, d0);
        calls[1] = LatchAccountBase.Call(t1, v1, d1);
    }

    /// @dev Reference implementation of the spec digest, independent of the contract code.
    function specDigest(address account, uint256 nonce, uint64 deadline, LatchAccountBase.Call[] memory calls)
        internal
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(
                keccak256("latch.account.v1"), block.chainid, account, nonce, deadline, keccak256(abi.encode(calls))
            )
        );
    }
}
