// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {LatchAccountBase} from "../src/LatchAccountBase.sol";
import {LatchZKAccount} from "../src/LatchZKAccount.sol";
import {LatchZKAccountFactory} from "../src/LatchZKAccountFactory.sol";

/// @notice End-to-end run of LatchZKAccount on a live chain. The same operation shape (send 0.00005 ETH to the
///         relayer) is authorised twice: once with an SP1 Groth16 proof (`executeWithProof`, nonce 0) and once with the
///         ML-DSA-44 signature itself (`execute`, nonce 1), so the two gas numbers compare like for like.
///         The ML-DSA key, the signatures and the proof input come from scripts/e2e-zk.ts; the proof from the
///         zk-mldsa-proof workflow.
///   npx tsx scripts/e2e-zk.ts keys
///   forge script script/E2EZK.s.sol --sig "setup()" --rpc-url $RPC --keystore <ks> --password-file <pw> --sender <addr> --broadcast
///   npx tsx scripts/e2e-zk.ts sign                    (writes the prover input; run the workflow on it)
///   npx tsx scripts/e2e-zk.ts proof <workflow proof json>   (checks the proof on-chain, adds it to the ops file)
///   forge script script/E2EZK.s.sol --sig "act()" ... --broadcast
///   npx tsx scripts/e2e-zk.ts record
contract E2EZK is Script {
    uint256 constant FUNDING = 0.0002 ether;
    uint64 constant RECOVERY_DELAY = 1 days;

    function _path(string memory kind) internal view returns (string memory) {
        return string.concat("deployments/e2e-zk-", vm.toString(block.chainid), ".", kind, ".json");
    }

    function setup() external {
        string memory inputs = vm.readFile(_path("inputs"));
        bytes memory pk = vm.parseJsonBytes(inputs, ".pk");
        bytes32 salt = vm.parseJsonBytes32(inputs, ".salt");
        string memory zk = vm.readFile(string.concat("deployments/", vm.toString(block.chainid), "-zk.json"));
        LatchZKAccountFactory factory = LatchZKAccountFactory(vm.parseJsonAddress(zk, ".LatchZKAccountFactory"));

        vm.startBroadcast();
        address relayer = msg.sender;
        // The relayer is also the guardian here, so the run can show that a guardian may switch proofs off.
        address account = factory.create(pk, relayer, RECOVERY_DELAY, 0, true, salt);
        (bool ok,) = account.call{value: FUNDING}("");
        require(ok, "fund");
        vm.stopBroadcast();

        console2.log("LatchZKAccount", account);
        string memory k = "e2eZkState";
        vm.serializeAddress(k, "factory", address(factory));
        vm.serializeAddress(k, "relayer", relayer);
        string memory out = vm.serializeAddress(k, "account", account);
        vm.writeJson(out, _path("state"));
    }

    function _calls(string memory ops, string memory op) internal pure returns (LatchAccountBase.Call[] memory calls) {
        calls = new LatchAccountBase.Call[](1);
        calls[0] = LatchAccountBase.Call(
            vm.parseJsonAddress(ops, string.concat(".", op, ".to")),
            vm.parseJsonUint(ops, string.concat(".", op, ".value")),
            ""
        );
    }

    function act() external {
        string memory ops = vm.readFile(_path("ops"));
        LatchZKAccount account = LatchZKAccount(payable(vm.parseJsonAddress(ops, ".account")));
        uint64 deadline = uint64(vm.parseJsonUint(ops, ".deadline"));
        LatchAccountBase.Call[] memory c0 = _calls(ops, "proofOp");
        LatchAccountBase.Call[] memory c1 = _calls(ops, "signatureOp");
        bytes memory proof = vm.parseJsonBytes(ops, ".proofOp.proof");
        bytes memory sig = vm.parseJsonBytes(ops, ".signatureOp.sig");
        require(account.nonce() == 0, "account already used");
        require(account.executeDigest(c0, deadline) == vm.parseJsonBytes32(ops, ".proofOp.digest"), "digest 0");

        vm.startBroadcast();
        account.executeWithProof(c0, deadline, proof);
        account.execute(c1, deadline, sig);
        vm.stopBroadcast();

        require(account.nonce() == 2, "nonce");
    }
}
