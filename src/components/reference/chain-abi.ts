// ABIs the reference tools need that are not in src/lib/latch/abi.ts: the two verifiers, the self-call admin
// functions of accounts and controllers, and a few common contract calls for the calldata decoder.
import { parseAbi } from "viem";

export const verifierAbi = parseAbi(["function verify(bytes pk, bytes message, bytes ctx, bytes sig) view returns (bool)"]);

/** Functions an account or controller only accepts from itself (inside execute / a queued op). */
export const selfCallAbi = parseAbi([
  "function setDailyLimit(uint256 newLimit)",
  "function applyDailyLimit()",
  "function cancelDailyLimit()",
  "function setGuardian(address guardian, uint64 recoveryDelay)",
  "function cancelRecovery()",
  "function rotateKey(bytes newPk)",
  "function rotateKeys(bytes newMldsaPk, bytes32 newSlhPk)",
  "function setDelay(uint64 newDelay)",
]);

export const commonAbi = parseAbi([
  "function transfer(address to, uint256 amount) returns (bool)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function transferFrom(address from, address to, uint256 amount) returns (bool)",
  "function transferOwnership(address newOwner)",
  "function renounceOwnership()",
  "function acceptOwnership()",
  "function grantRole(bytes32 role, address account)",
  "function revokeRole(bytes32 role, address account)",
  "function upgradeToAndCall(address newImplementation, bytes data)",
  "function upgradeAndCall(address proxy, address implementation, bytes data)",
  "function pause()",
  "function unpause()",
]);
