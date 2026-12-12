// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IGuard, Operation} from "../../src/interfaces/ISafe.sol";

/// @dev Stand-in for MLDSA44Verifier in logic tests: a "signature" is
///      keccak256(abi.encode(keccak256(pk), message, ctx)). The expanded key carries keccak256(pk) in its first word.
contract MockMLDSAVerifier {
    function expandKey(bytes calldata pk) external pure returns (bytes memory ek) {
        require(pk.length == 1312, "pk length");
        ek = new bytes(15424);
        bytes32 h = keccak256(pk);
        assembly {
            mstore(add(ek, 0x20), h)
        }
    }

    function verifyExpanded(bytes calldata ek, bytes calldata message, bytes calldata ctx, bytes calldata sig)
        external
        pure
        returns (bool)
    {
        if (ek.length != 15424 || sig.length != 32) return false;
        return bytes32(sig) == keccak256(abi.encode(bytes32(ek[0:32]), message, ctx));
    }

    function verify(bytes calldata pk, bytes calldata message, bytes calldata ctx, bytes calldata sig)
        external
        pure
        returns (bool)
    {
        if (sig.length != 32) return false;
        return bytes32(sig) == keccak256(abi.encode(keccak256(pk), message, ctx));
    }

    function sign(bytes memory pk, bytes32 digest) external pure returns (bytes memory) {
        return abi.encodePacked(keccak256(abi.encode(keccak256(pk), abi.encodePacked(digest), bytes("latch/v1"))));
    }
}

/// @dev Stand-in for SLHDSASha2128sVerifier: a "signature" is keccak256(abi.encode(pk, message, ctx)).
contract MockSLHVerifier {
    function verify(bytes calldata pk, bytes calldata message, bytes calldata ctx, bytes calldata sig)
        external
        pure
        returns (bool)
    {
        if (sig.length != 32) return false;
        return bytes32(sig) == keccak256(abi.encode(pk, message, ctx));
    }

    function sign(bytes32 pk, bytes32 digest) external pure returns (bytes memory) {
        return
            abi.encodePacked(keccak256(abi.encode(abi.encodePacked(pk), abi.encodePacked(digest), bytes("latch/v1"))));
    }
}

contract MockTarget {
    uint256 public stored;
    address public lastCaller;
    uint256 public received;

    function store(uint256 v) external payable {
        stored = v;
        lastCaller = msg.sender;
        received += msg.value;
    }

    function fail() external pure {
        revert("nope");
    }

    receive() external payable {
        received += msg.value;
    }
}

/// @dev Minimal Ownable-style contract protected by a LatchController.
contract MockOwnable {
    address public owner;
    uint256 public value;

    error NotOwner();

    constructor(address owner_) {
        owner = owner_;
    }

    function setValue(uint256 v) external {
        if (msg.sender != owner) revert NotOwner();
        value = v;
    }

    function transferOwnership(address newOwner) external {
        if (msg.sender != owner) revert NotOwner();
        owner = newOwner;
    }
}

/// @dev Pausable surface used by the break-glass tests: only `pauser` may pause, and only once.
contract MockPausable {
    bool public paused;
    address public pauser;

    error AlreadyPaused();
    error NotPauser();

    event Paused(address indexed by);

    constructor(address pauser_) {
        pauser = pauser_;
    }

    function pause() external {
        if (msg.sender != pauser) revert NotPauser();
        if (paused) revert AlreadyPaused();
        paused = true;
        emit Paused(msg.sender);
    }
}

/// @dev Target with no `pause()` function (and no fallback), for the negative break-glass case.
contract MockUnpausable {
    uint256 public ok;

    function doThing() external {
        ok = 1;
    }
}

/// @dev Like MockMLDSAVerifier, but signatures have the real ML-DSA-44 length (2420 bytes): the mock signature in
///      the first 32 bytes, zeros after it. Used where the contract parses signatures by length (LatchSafeGuard).
contract MockMLDSAVerifierFullSig {
    function expandKey(bytes calldata pk) external pure returns (bytes memory ek) {
        require(pk.length == 1312, "pk length");
        ek = new bytes(15424);
        bytes32 h = keccak256(pk);
        assembly {
            mstore(add(ek, 0x20), h)
        }
    }

    function verifyExpanded(bytes calldata ek, bytes calldata message, bytes calldata ctx, bytes calldata sig)
        external
        pure
        returns (bool)
    {
        if (ek.length != 15424 || sig.length != 2420) return false;
        if (keccak256(sig[32:]) != keccak256(new bytes(2388))) return false;
        return bytes32(sig[0:32]) == keccak256(abi.encode(bytes32(ek[0:32]), message, ctx));
    }

    function sign(bytes memory pk, bytes32 digest) external pure returns (bytes memory sig) {
        sig = new bytes(2420);
        bytes32 s = keccak256(abi.encode(keccak256(pk), abi.encodePacked(digest), bytes("latch/v1")));
        assembly {
            mstore(add(sig, 0x20), s)
        }
    }
}

/// @dev Safe stand-in with the same guard flow as Safe v1.3 / v1.4 `execTransaction`: hash the transaction at the
///      current nonce, increment the nonce, call `guard.checkTransaction`, run the call, call
///      `guard.checkAfterExecution`. Owner signatures are NOT checked here (the guard never reads them); the test
///      passes a dummy 65-byte owner signature so the layout matches a real one-owner Safe.
contract MockSafe {
    uint256 public nonce;
    address public guard;

    error GuardRejected();

    receive() external payable {}

    function setGuard(address g) external {
        guard = g;
    }

    function setNonce(uint256 n) external {
        nonce = n;
    }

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
        uint256 n
    ) public view returns (bytes32) {
        return keccak256(
            abi.encode(
                address(this),
                to,
                value,
                keccak256(data),
                operation,
                safeTxGas,
                baseGas,
                gasPrice,
                gasToken,
                refundReceiver,
                n
            )
        );
    }

    function execTransaction(address to, uint256 value, bytes calldata data, bytes calldata signatures)
        external
        returns (bool success)
    {
        bytes32 txHash = getTransactionHash(to, value, data, Operation.Call, 0, 0, 0, address(0), address(0), nonce);
        nonce++;
        if (guard != address(0)) {
            IGuard(guard)
                .checkTransaction(
                    to, value, data, Operation.Call, 0, 0, 0, address(0), payable(address(0)), signatures, msg.sender
                );
        }
        (success,) = to.call{value: value}(data);
        if (guard != address(0)) IGuard(guard).checkAfterExecution(txHash, success);
    }
}
