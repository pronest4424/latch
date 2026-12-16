// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {LatchMerkleDistributor} from "../src/rewards/LatchMerkleDistributor.sol";

/// @notice Deploys LatchMerkleDistributor for the weekly revenue-to-holders rewards.
///         REWARDS_OWNER (publishes weeks; a Latch controller or a multisig) and REVENUE_WALLET (receives swept, unclaimed
///         tokens) are required and must not be the deploying wallet. REWARDS_TOKEN defaults to USDG on Robinhood Chain,
///         REWARDS_CLAIM_WINDOW to 8 weeks. Nothing else is configurable afterwards: the contract has no admin.
/// Usage:
///   REWARDS_OWNER=0x.. REVENUE_WALLET=0x.. forge script script/DeployRewards.s.sol --rpc-url <rpc> --account <ks> --sender <addr> --broadcast
/// Writes deployments/<chainid>-rewards.json.
contract DeployRewards is Script {
    address constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;

    function run() external returns (LatchMerkleDistributor d) {
        address token = vm.envOr("REWARDS_TOKEN", USDG);
        address owner = vm.envAddress("REWARDS_OWNER");
        address sweepTo = vm.envAddress("REVENUE_WALLET");
        uint256 window = vm.envOr("REWARDS_CLAIM_WINDOW", uint256(8 weeks));
        require(owner != msg.sender && sweepTo != msg.sender, "owner and revenue wallet must not be the deployer");
        require(owner != sweepTo, "owner and revenue wallet should be different addresses");

        vm.startBroadcast();
        d = new LatchMerkleDistributor(token, owner, sweepTo, window);
        vm.stopBroadcast();

        console2.log("LatchMerkleDistributor", address(d));
        console2.log("token  ", token);
        console2.log("owner  ", owner);
        console2.log("sweepTo", sweepTo);
        console2.log("window ", window);

        string memory k = "rewards";
        vm.serializeUint(k, "chainId", block.chainid);
        vm.serializeUint(k, "deployBlock", l2BlockNumber());
        vm.serializeAddress(k, "token", token);
        vm.serializeAddress(k, "owner", owner);
        vm.serializeAddress(k, "sweepTo", sweepTo);
        vm.serializeUint(k, "claimWindow", window);
        string memory out = vm.serializeAddress(k, "LatchMerkleDistributor", address(d));
        vm.writeJson(out, string.concat("deployments/", vm.toString(block.chainid), "-rewards.json"));
    }

    /// @dev On Robinhood Chain (Arbitrum Orbit) `block.number` is the L1 block number, so the chain's own head is read
    ///      over RPC (eth_blockNumber returns its quantity as big-endian bytes). The contract is created at or after it.
    function l2BlockNumber() internal returns (uint256 n) {
        bytes memory r = vm.rpc("eth_blockNumber", "[]");
        for (uint256 i; i < r.length; i++) n = (n << 8) | uint8(r[i]);
    }
}
