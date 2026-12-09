// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title SSTORE2
/// @notice Stores a byte string as the runtime code of a tiny contract (code = 0x00 || data) and reads it back
///         with EXTCODECOPY. Much cheaper than storage slots for large immutable blobs such as public keys.
/// @dev The leading 0x00 (STOP) makes the data contract inert if anyone calls it.
library SSTORE2 {
    error SSTORE2WriteFailed();
    error SSTORE2ReadOutOfBounds();

    /// @dev Creation prefix: PUSH2 size; DUP1; PUSH1 0x0c; PUSH1 0; CODECOPY; PUSH1 0; RETURN (12 bytes).
    function write(bytes memory data) internal returns (address ptr) {
        uint256 n = data.length + 1;
        if (n > 24576) revert SSTORE2WriteFailed();
        bytes memory code = abi.encodePacked(hex"61", uint16(n), hex"80600c6000396000f300", data);
        assembly {
            ptr := create(0, add(code, 0x20), mload(code))
        }
        if (ptr == address(0)) revert SSTORE2WriteFailed();
    }

    /// @notice Length of the data stored at `ptr`.
    function size(address ptr) internal view returns (uint256 n) {
        n = ptr.code.length;
        if (n != 0) n -= 1;
    }

    /// @notice Read `len` bytes starting at `start` from the data stored at `ptr`.
    function read(address ptr, uint256 start, uint256 len) internal view returns (bytes memory out) {
        if (start + len > size(ptr)) revert SSTORE2ReadOutOfBounds();
        out = new bytes(len);
        assembly {
            extcodecopy(ptr, add(out, 0x20), add(start, 1), len)
        }
    }

    /// @notice Read all data stored at `ptr`.
    function read(address ptr) internal view returns (bytes memory) {
        return read(ptr, 0, size(ptr));
    }
}
