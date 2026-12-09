// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {MLDSA44Verifier} from "../src/verifiers/MLDSA44Verifier.sol";
import {SLHDSASha2128sVerifier} from "../src/verifiers/SLHDSASha2128sVerifier.sol";
import {IMLDSA44Verifier, ISLHDSAVerifier} from "../src/interfaces/IVerifiers.sol";
import {LatchAccountFactory} from "../src/LatchAccountFactory.sol";
import {LatchHybridFactory} from "../src/LatchHybridFactory.sol";
import {LatchControllerFactory} from "../src/LatchControllerFactory.sol";

/// @notice Deploys both verifiers and the three factories (each factory deploys its locked implementation).
/// Usage (the signer comes from the forge CLI, e.g. --account / --ledger / --private-key; nothing secret is
/// read or written here):
///   forge script script/Deploy.s.sol --rpc-url $RH_TESTNET_RPC --broadcast --account deployer
/// Writes the addresses to deployments/<chainid>.json.
contract Deploy is Script {
    function run()
        external
        returns (
            MLDSA44Verifier mldsa,
            SLHDSASha2128sVerifier slh,
            LatchAccountFactory accountFactory,
            LatchHybridFactory hybridFactory,
            LatchControllerFactory controllerFactory
        )
    {
        vm.startBroadcast();
        mldsa = new MLDSA44Verifier();
        slh = new SLHDSASha2128sVerifier();
        accountFactory = new LatchAccountFactory(IMLDSA44Verifier(address(mldsa)));
        hybridFactory = new LatchHybridFactory(IMLDSA44Verifier(address(mldsa)), ISLHDSAVerifier(address(slh)));
        controllerFactory = new LatchControllerFactory(IMLDSA44Verifier(address(mldsa)));
        vm.stopBroadcast();

        console2.log("chainId                ", block.chainid);
        console2.log("MLDSA44Verifier        ", address(mldsa));
        console2.log("SLHDSASha2128sVerifier ", address(slh));
        console2.log("LatchAccountFactory    ", address(accountFactory));
        console2.log("LatchHybridFactory     ", address(hybridFactory));
        console2.log("LatchControllerFactory ", address(controllerFactory));

        string memory k = "deployment";
        vm.serializeUint(k, "chainId", block.chainid);
        vm.serializeAddress(k, "MLDSA44Verifier", address(mldsa));
        vm.serializeAddress(k, "SLHDSASha2128sVerifier", address(slh));
        vm.serializeAddress(k, "LatchAccountFactory", address(accountFactory));
        vm.serializeAddress(k, "LatchAccountImplementation", accountFactory.implementation());
        vm.serializeAddress(k, "LatchHybridFactory", address(hybridFactory));
        vm.serializeAddress(k, "LatchHybridImplementation", hybridFactory.implementation());
        vm.serializeAddress(k, "LatchControllerFactory", address(controllerFactory));
        string memory out = vm.serializeAddress(k, "LatchControllerImplementation", controllerFactory.implementation());
        vm.writeJson(out, string.concat("deployments/", vm.toString(block.chainid), ".json"));
    }
}
