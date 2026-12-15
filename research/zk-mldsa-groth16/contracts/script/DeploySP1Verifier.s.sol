// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {SP1Verifier} from "@sp1-contracts/v6.1.0/SP1VerifierGroth16.sol";

/// @notice Deploys Succinct's immutable SP1VerifierGroth16 v6.1.0 (github.com/succinctlabs/sp1-contracts, tag v6.1.1,
///         commit d3629729, fetched by script/fetch-deps.sh) with this project's compiler settings. It produces the
///         same bytecode as the testnet instance 0xa9b1577019BC6B5963f7b7EEe7d848E42A6Ea0Df that the real-proof tests ran
///         against, so `cast code` on both must match after deployment.
///
///         Succinct's canonical address (0xb69f2584…f4e2, CREATE2 salt 9) cannot be reproduced from another machine:
///         its metadata hash covers the original build's absolute paths. Its runtime code differs from ours only in
///         the metadata and the compiler settings, not in the verification logic.
/// Usage (from research/zk-mldsa-groth16/contracts, after `bash script/fetch-deps.sh`):
///   forge script script/DeploySP1Verifier.s.sol --rpc-url <rpc> --account <keystore> --broadcast
contract DeploySP1Verifier is Script {
    function run() external returns (SP1Verifier verifier) {
        vm.startBroadcast();
        verifier = new SP1Verifier();
        vm.stopBroadcast();

        require(keccak256(bytes(verifier.VERSION())) == keccak256("v6.1.0"), "not v6.1.0");
        console2.log("chainId            ", block.chainid);
        console2.log("SP1VerifierGroth16 ", address(verifier));
        console2.log("VERSION            ", verifier.VERSION());
        console2.logBytes32(verifier.VERIFIER_HASH());
    }
}
