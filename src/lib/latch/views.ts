// Read-only views and events of the Latch contracts (contracts/src). Used by the public status pages.
import { keccak256, stringToBytes, parseAbiItem } from "viem";

export const KIND = {
  account: keccak256(stringToBytes("latch.account.v1")),
  hybrid: keccak256(stringToBytes("latch.hybrid.v1")),
  zk: keccak256(stringToBytes("latch.zkaccount.v1")),
  controller: keccak256(stringToBytes("latch.controller.v1")),
} as const;

export type LatchKind = keyof typeof KIND;

export function kindOf(tag: string | null | undefined): LatchKind | null {
  if (!tag) return null;
  const t = tag.toLowerCase();
  return (Object.keys(KIND) as LatchKind[]).find((k) => KIND[k] === t) ?? null;
}

export const latchKindAbi = [
  { type: "function", name: "latchKind", stateMutability: "pure", inputs: [], outputs: [{ type: "bytes32" }] },
] as const;

/** LatchAccountBase views (LatchAccount and LatchHybridAccount). */
export const accountViewsAbi = [
  ...latchKindAbi,
  {
    type: "function",
    name: "accountState",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "nonce_", type: "uint256" },
      { name: "dailyLimit_", type: "uint256" },
      { name: "spentToday", type: "uint256" },
      { name: "pendingLimit", type: "uint256" },
      { name: "pendingLimitEta", type: "uint64" },
      { name: "guardian_", type: "address" },
      { name: "recoveryDelay_", type: "uint64" },
      { name: "pendingRecoveryKeyHash", type: "bytes32" },
      { name: "recoveryEta", type: "uint64" },
    ],
  },
  { type: "function", name: "remainingToday", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "keyHash", stateMutability: "view", inputs: [], outputs: [{ type: "bytes32" }] },
  { type: "function", name: "slhPublicKey", stateMutability: "view", inputs: [], outputs: [{ type: "bytes32" }] },
] as const;

/** LatchController views. */
export const controllerViewsAbi = [
  ...latchKindAbi,
  {
    type: "function",
    name: "controllerState",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "nonce_", type: "uint256" },
      { name: "delay_", type: "uint64" },
      { name: "keyHash_", type: "bytes32" },
    ],
  },
  {
    type: "function",
    name: "getOp",
    stateMutability: "view",
    inputs: [{ name: "opId", type: "bytes32" }],
    outputs: [
      { name: "status", type: "uint8" },
      { name: "eta", type: "uint64" },
    ],
  },
] as const;

export const OP_STATUS = { 0: "unset", 1: "queued", 2: "done", 3: "cancelled" } as const;
export const CONTROLLER_GRACE_S = 14 * 24 * 3600;

export const controllerEvents = {
  Queued: parseAbiItem("event Queued(bytes32 indexed opId, address indexed target, uint256 value, bytes data, bytes32 salt, uint64 eta)"),
  Executed: parseAbiItem("event Executed(bytes32 indexed opId, address indexed target, uint256 value, bytes data, bytes32 salt)"),
  Cancelled: parseAbiItem("event Cancelled(bytes32 indexed opId)"),
} as const;

export const accountEvents = {
  Executed: parseAbiItem("event Executed(uint256 indexed nonce, bytes32 indexed digest, uint256 calls, uint256 value)"),
  RecoveryInitiated: parseAbiItem("event RecoveryInitiated(address indexed guardian, bytes32 indexed newKeyHash, uint64 eta)"),
  DailyLimitScheduled: parseAbiItem("event DailyLimitScheduled(uint256 newLimit, uint64 eta)"),
} as const;
