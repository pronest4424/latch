// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @dev Stand-in for MLDSA44Verifier in logic tests: a "signature" is
///      keccak256(abi.encode(keccak256(pk), message, ctx)). The expanded key carries keccak256(pk) in its first word.
contract MockMLDSAVerifier {
    function expandKey(bytes calldata pk) external pure returns (bytes memory ek) {
        require(pk.length == 1312, "pk length");
        ek = new bytes(15424);
        bytes32 h = keccak256(pk);
        assembly {
            mstore(add(ek, 0x20), h)
        }
    }

    function verifyExpanded(bytes calldata ek, bytes calldata message, bytes calldata ctx, bytes calldata sig)
        external
        pure
        returns (bool)
    {
        if (ek.length != 15424 || sig.length != 32) return false;
        return bytes32(sig) == keccak256(abi.encode(bytes32(ek[0:32]), message, ctx));
    }

    function verify(bytes calldata pk, bytes calldata message, bytes calldata ctx, bytes calldata sig)
        external
        pure
        returns (bool)
    {
        if (sig.length != 32) return false;
        return bytes32(sig) == keccak256(abi.encode(keccak256(pk), message, ctx));
    }

    function sign(bytes memory pk, bytes32 digest) external pure returns (bytes memory) {
        return abi.encodePacked(keccak256(abi.encode(keccak256(pk), abi.encodePacked(digest), bytes("latch/v1"))));
    }
}

/// @dev Stand-in for SLHDSASha2128sVerifier: a "signature" is keccak256(abi.encode(pk, message, ctx)).
contract MockSLHVerifier {
    function verify(bytes calldata pk, bytes calldata message, bytes calldata ctx, bytes calldata sig)
        external
        pure
        returns (bool)
    {
        if (sig.length != 32) return false;
        return bytes32(sig) == keccak256(abi.encode(pk, message, ctx));
    }

    function sign(bytes32 pk, bytes32 digest) external pure returns (bytes memory) {
        return
            abi.encodePacked(keccak256(abi.encode(abi.encodePacked(pk), abi.encodePacked(digest), bytes("latch/v1"))));
    }
}

contract MockTarget {
    uint256 public stored;
    address public lastCaller;
    uint256 public received;

    function store(uint256 v) external payable {
        stored = v;
        lastCaller = msg.sender;
        received += msg.value;
    }

    function fail() external pure {
        revert("nope");
    }

    receive() external payable {
        received += msg.value;
    }
}

/// @dev Minimal Ownable-style contract protected by a LatchController.
contract MockOwnable {
    address public owner;
    uint256 public value;

    error NotOwner();

    constructor(address owner_) {
        owner = owner_;
    }

    function setValue(uint256 v) external {
        if (msg.sender != owner) revert NotOwner();
        value = v;
    }

    function transferOwnership(address newOwner) external {
        if (msg.sender != owner) revert NotOwner();
        owner = newOwner;
    }
}
