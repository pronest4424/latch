// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice A stand-in for a protocol contract run by one wallet key (ECDSA): the owner can change a fee and hand
///         over ownership. Used on testnet to record the inspector -> migration plan -> Latch controller flow.
///         Not part of Latch.
contract DemoOwnable {
    address public owner;
    uint256 public feeBps;

    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event FeeChanged(uint256 feeBps);

    error NotOwner();

    constructor() {
        owner = msg.sender;
        emit OwnershipTransferred(address(0), msg.sender);
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    function setFee(uint256 feeBps_) external onlyOwner {
        feeBps = feeBps_;
        emit FeeChanged(feeBps_);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }
}
