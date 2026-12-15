// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {IMLDSA44Verifier} from "../src/interfaces/IVerifiers.sol";
import {ISP1Verifier} from "../src/interfaces/IProofVerifiers.sol";
import {LatchMLDSAProofVerifier} from "../src/verifiers/LatchMLDSAProofVerifier.sol";
import {LatchZKAccountFactory} from "../src/LatchZKAccountFactory.sol";

/// @notice Deploys the ZK account next to an existing Latch deployment, re-using its MLDSA44Verifier:
///         LatchMLDSAProofVerifier (bound to an SP1VerifierGroth16 and the Latch guest's vkey) and
///         LatchZKAccountFactory (which deploys its locked LatchZKAccount implementation). Nothing else is touched.
///
///         SP1_VERIFIER must be an immutable SP1VerifierGroth16 of the circuit version the vkey was made with
///         (v6.1.0 for sp1-sdk 6.10.0), deployed from github.com/succinctlabs/sp1-contracts. On testnet 46630 that is
///         0xa9b1577019BC6B5963f7b7EEe7d848E42A6Ea0Df (deploy one with
///         research/zk-mldsa-groth16/contracts/script/DeploySP1Verifier.s.sol). The program vkey is not an input: it is
///         read from research/zk-mldsa-groth16/program/vkey.txt, the committed vkey of the reproducible (Docker, --locked)
///         guest build that the zk-mldsa-proof workflow checks on every run.
/// Usage (signer from the forge CLI; nothing secret is read or written here):
///   SP1_VERIFIER=0x.. forge script script/DeployZK.s.sol --rpc-url $RPC --broadcast --account deployer
/// Reads deployments/<chainid>.json, writes deployments/<chainid>-zk.json.
contract DeployZK is Script {
    function run() external returns (LatchMLDSAProofVerifier proofVerifier, LatchZKAccountFactory factory) {
        string memory v1 = vm.readFile(string.concat("deployments/", vm.toString(block.chainid), ".json"));
        address mldsa = vm.parseJsonAddress(v1, ".MLDSA44Verifier");
        require(mldsa.code.length > 0, "MLDSA44Verifier not deployed on this chain");
        address sp1 = vm.envAddress("SP1_VERIFIER");
        bytes32 vkey = vm.parseBytes32(vm.trim(vm.readFile("../research/zk-mldsa-groth16/program/vkey.txt")));
        require(sp1.code.length > 0, "SP1_VERIFIER has no code on this chain");

        vm.startBroadcast();
        proofVerifier = new LatchMLDSAProofVerifier(ISP1Verifier(sp1), vkey);
        factory = new LatchZKAccountFactory(IMLDSA44Verifier(mldsa), proofVerifier);
        vm.stopBroadcast();

        console2.log("chainId                     ", block.chainid);
        console2.log("SP1VerifierGroth16          ", sp1);
        console2.log("programVKey                 ", vm.toString(vkey));
        console2.log("LatchMLDSAProofVerifier     ", address(proofVerifier));
        console2.log("LatchZKAccountFactory       ", address(factory));
        console2.log("LatchZKAccountImplementation", factory.implementation());

        string memory k = "deploymentZK";
        vm.serializeUint(k, "chainId", block.chainid);
        vm.serializeAddress(k, "MLDSA44Verifier", mldsa);
        vm.serializeAddress(k, "SP1VerifierGroth16", sp1);
        vm.serializeBytes32(k, "programVKey", vkey);
        vm.serializeAddress(k, "LatchMLDSAProofVerifier", address(proofVerifier));
        vm.serializeAddress(k, "LatchZKAccountFactory", address(factory));
        string memory out = vm.serializeAddress(k, "LatchZKAccountImplementation", factory.implementation());
        vm.writeJson(out, string.concat("deployments/", vm.toString(block.chainid), "-zk.json"));
    }
}
