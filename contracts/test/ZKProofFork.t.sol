// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ISP1Verifier} from "../src/interfaces/IProofVerifiers.sol";
import {LatchMLDSAProofVerifier} from "../src/verifiers/LatchMLDSAProofVerifier.sol";

/// @notice LatchMLDSAProofVerifier against the real SP1VerifierGroth16 v6.1.0 deployed on Robinhood Chain testnet and
///         a real SP1 Groth16 proof of an ML-DSA-44 signature (contracts/test/fixtures/zk-mldsa44-proof-*.json, made
///         by .github/workflows/zk-mldsa-proof.yml).
///         Needs network access: LATCH_TESTNET_RPC=https://rpc.testnet.chain.robinhood.com forge test --mc ZKProofFork -vv
///         Skipped when LATCH_TESTNET_RPC is not set.
contract ZKProofForkTest is Test {
    /// @dev SP1VerifierGroth16 v6.1.0 on testnet 46630 (Sourcify match), see research/zk-mldsa-groth16/BENCHMARK.md.
    address constant SP1_GROTH16_V610 = 0xa9b1577019BC6B5963f7b7EEe7d848E42A6Ea0Df;

    function _fork() internal {
        string memory rpc = vm.envOr("LATCH_TESTNET_RPC", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true, "set LATCH_TESTNET_RPC to run the ZK proof fork test");
        }
        vm.createSelectFork(rpc);
        assertEq(block.chainid, 46630);
        assertGt(SP1_GROTH16_V610.code.length, 0);
    }

    function _check(string memory file) internal {
        string memory json = vm.readFile(file);
        bytes32 vkey = vm.parseJsonBytes32(json, ".vkey");
        bytes memory pk = vm.parseJsonBytes(json, ".pk");
        bytes32 digest = vm.parseJsonBytes32(json, ".digest");
        bytes memory proof = vm.parseJsonBytes(json, ".proof");
        bytes memory pvs = vm.parseJsonBytes(json, ".publicValues");

        LatchMLDSAProofVerifier v = new LatchMLDSAProofVerifier(ISP1Verifier(SP1_GROTH16_V610), vkey);
        assertEq(v.publicValues(keccak256(pk), digest), pvs, "public values encoding");

        uint256 g = gasleft();
        assertTrue(v.verifyProof(keccak256(pk), digest, proof), "real proof");
        emit log_named_uint("verifyProof gas (real proof, cold)", g - gasleft());

        assertFalse(v.verifyProof(keccak256(pk), digest ^ bytes32(uint256(1)), proof), "other digest");
        assertFalse(v.verifyProof(keccak256(abi.encodePacked(pk, uint8(0))), digest, proof), "other key");
        bytes memory bad = bytes.concat(proof);
        bad[bad.length - 1] ^= 0x01;
        assertFalse(v.verifyProof(keccak256(pk), digest, bad), "tampered proof");
    }

    function test_realProof_vk007897() public {
        _fork();
        _check("test/fixtures/zk-mldsa44-proof-vk007897.json");
    }

    /// @dev The proof the testnet e2e used: SP1 keccak precompile build (vkey 0x004f0e4c...), digest of nonce 0 of the
    ///      LatchZKAccount 0x0951C7ff6d418fC200a19adfaAEB1155BFd5013d (contracts/deployments/e2e-zk-46630.json).
    function test_realProof_vk004f0e_accountDigest() public {
        _fork();
        _check("test/fixtures/zk-mldsa44-proof-vk004f0e.json");
    }
}
