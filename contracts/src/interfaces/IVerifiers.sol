// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice ML-DSA-44 (FIPS 204) verifier, see `MLDSA44Verifier`.
interface IMLDSA44Verifier {
    function verify(bytes calldata pk, bytes calldata message, bytes calldata ctx, bytes calldata sig)
        external
        view
        returns (bool);

    function verifyExpanded(bytes calldata ek, bytes calldata message, bytes calldata ctx, bytes calldata sig)
        external
        view
        returns (bool);

    function expandKey(bytes calldata pk) external view returns (bytes memory);
}

/// @notice SLH-DSA-SHA2-128s (FIPS 205) verifier, see `SLHDSASha2128sVerifier`.
interface ISLHDSAVerifier {
    function verify(bytes calldata pk, bytes calldata message, bytes calldata ctx, bytes calldata sig)
        external
        view
        returns (bool);
}
