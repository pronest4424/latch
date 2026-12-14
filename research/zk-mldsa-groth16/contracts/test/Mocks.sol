// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ISP1Verifier} from "@sp1-contracts/ISP1Verifier.sol";

/// @notice Accepts everything and does no work: the baseline for measuring the wrapper's own overhead.
contract AcceptAllSP1Verifier is ISP1Verifier {
    function verifyProof(bytes32, bytes calldata, bytes calldata) external pure {}
}

/// @notice Accepts only one (vkey, publicValues) pair; checks that the wrapper passes exactly what it should.
contract StrictSP1Verifier is ISP1Verifier {
    bytes32 public immutable vkey;
    bytes32 public immutable publicValuesHash;

    error Mismatch();

    constructor(bytes32 vkey_, bytes memory publicValues) {
        vkey = vkey_;
        publicValuesHash = keccak256(publicValues);
    }

    function verifyProof(bytes32 programVKey, bytes calldata publicValues, bytes calldata) external view {
        if (programVKey != vkey || keccak256(publicValues) != publicValuesHash) revert Mismatch();
    }
}

/// @notice Burns all forwarded gas: the wrapper must still return false, not revert.
contract GasBurnerSP1Verifier is ISP1Verifier {
    function verifyProof(bytes32, bytes calldata, bytes calldata) external pure {
        assembly {
            invalid()
        }
    }
}
