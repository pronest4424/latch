// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Minimal Gnosis Safe + guard interfaces used by LatchSafeGuard.
///         Trimmed from safe-contracts v1.4.1 (@safe-global/safe-contracts), no external dependency.

enum Operation {
    Call,
    DelegateCall
}

/// @notice ERC-165 interface id implemented by any Safe guard contract (safe-contracts v1.3+).
interface IERC165 {
    function supportsInterface(bytes4 interfaceId) external view returns (bool);
}

/// @notice Safe guard hook interface (`bytes memory` as in Safe's own `Guard`; the selector is the same). Safe calls `checkTransaction` before the inner call and
///         `checkAfterExecution` after. A revert in either aborts the whole transaction.
interface IGuard is IERC165 {
    function checkTransaction(
        address to,
        uint256 value,
        bytes memory data,
        Operation operation,
        uint256 safeTxGas,
        uint256 baseGas,
        uint256 gasPrice,
        address gasToken,
        address payable refundReceiver,
        bytes memory signatures,
        address msgSender
    ) external;

    function checkAfterExecution(bytes32 txHash, bool success) external;
}

/// @notice Subset of Gnosis Safe we read from.
interface ISafe {
    function nonce() external view returns (uint256);

    function getTransactionHash(
        address to,
        uint256 value,
        bytes calldata data,
        Operation operation,
        uint256 safeTxGas,
        uint256 baseGas,
        uint256 gasPrice,
        address gasToken,
        address refundReceiver,
        uint256 _nonce
    ) external view returns (bytes32);
}
