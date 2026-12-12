// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {IMLDSA44Verifier, ISLHDSAVerifier} from "../src/interfaces/IVerifiers.sol";
import {LatchBatchVerifier} from "../src/LatchBatchVerifier.sol";
import {LatchControllerV2Factory} from "../src/LatchControllerV2Factory.sol";

/// @notice Deploys the v2 additions next to an existing Latch deployment, re-using its verifiers:
///         LatchBatchVerifier and LatchControllerV2Factory (which deploys its locked LatchControllerV2 implementation).
///         The v1 contracts are not touched. LatchSafeGuard is per Safe and is not deployed here.
/// Usage (signer from the forge CLI, e.g. --account; nothing secret is read or written here):
///   forge script script/DeployV2.s.sol --rpc-url $RH_TESTNET_RPC --broadcast --account deployer
/// Reads deployments/<chainid>.json, writes deployments/<chainid>-v2.json.
contract DeployV2 is Script {
    function run() external returns (LatchBatchVerifier batch, LatchControllerV2Factory controllerV2Factory) {
        string memory v1 = vm.readFile(string.concat("deployments/", vm.toString(block.chainid), ".json"));
        address mldsa = vm.parseJsonAddress(v1, ".MLDSA44Verifier");
        address slh = vm.parseJsonAddress(v1, ".SLHDSASha2128sVerifier");
        require(mldsa.code.length > 0 && slh.code.length > 0, "verifiers not deployed on this chain");

        vm.startBroadcast();
        batch = new LatchBatchVerifier(IMLDSA44Verifier(mldsa), ISLHDSAVerifier(slh));
        controllerV2Factory = new LatchControllerV2Factory(IMLDSA44Verifier(mldsa));
        vm.stopBroadcast();

        console2.log("chainId                         ", block.chainid);
        console2.log("LatchBatchVerifier              ", address(batch));
        console2.log("LatchControllerV2Factory        ", address(controllerV2Factory));
        console2.log("LatchControllerV2Implementation ", controllerV2Factory.implementation());

        string memory k = "deploymentV2";
        vm.serializeUint(k, "chainId", block.chainid);
        vm.serializeAddress(k, "MLDSA44Verifier", mldsa);
        vm.serializeAddress(k, "SLHDSASha2128sVerifier", slh);
        vm.serializeAddress(k, "LatchBatchVerifier", address(batch));
        vm.serializeAddress(k, "LatchControllerV2Factory", address(controllerV2Factory));
        string memory out =
            vm.serializeAddress(k, "LatchControllerV2Implementation", controllerV2Factory.implementation());
        vm.writeJson(out, string.concat("deployments/", vm.toString(block.chainid), "-v2.json"));
    }
}
