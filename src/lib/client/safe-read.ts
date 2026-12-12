"use client";
// Reads of a Safe (v1.3 / v1.4) and its transaction guard from the browser (public RPC). No keys involved.
import { getAddress, keccak256, parseAbi, stringToBytes, zeroAddress, type Address, type Hex } from "viem";
import { latchSafeGuardAbi } from "@/contracts/abis";
import type { NetworkName } from "../latch/chains";
import { publicClient } from "./wallet";

/** Storage slot where Safe v1.3+ keeps its guard: keccak256("guard_manager.guard.address"). */
export const GUARD_SLOT = keccak256(stringToBytes("guard_manager.guard.address"));
export const KIND_SAFE_GUARD = keccak256(stringToBytes("latch.safe.guard.v1"));
const SENTINEL = "0x0000000000000000000000000000000000000001" as Address;

export const safeAbi = parseAbi([
  "function VERSION() view returns (string)",
  "function getThreshold() view returns (uint256)",
  "function getOwners() view returns (address[])",
  "function nonce() view returns (uint256)",
  "function getModulesPaginated(address start, uint256 pageSize) view returns (address[] array, address next)",
  "function getTransactionHash(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, uint256 _nonce) view returns (bytes32)",
  "function execTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures) payable returns (bool)",
  "function setGuard(address guard)",
]);

export type GuardInfo = {
  address: Address;
  /** latchKind() answers keccak256("latch.safe.guard.v1"). */
  isLatch: boolean;
  /** The Safe the guard is bound to (LatchSafeGuard.safe()), when it is a Latch guard. */
  boundSafe: Address | null;
  keyHash: Hex | null;
};

export type SafeState = {
  address: Address;
  version: string;
  threshold: number;
  owners: Address[];
  nonce: bigint;
  /** Enabled modules (first 10). Modules run transactions without the guard on Safe v1.3 / v1.4. */
  modules: Address[];
  moreModules: boolean;
  guard: GuardInfo | null;
};

export async function readGuard(network: NetworkName, guard: Address): Promise<GuardInfo> {
  const pc = publicClient(network);
  const kind = (await pc.readContract({ address: guard, abi: latchSafeGuardAbi, functionName: "latchKind" }).catch(() => null)) as Hex | null;
  if (kind !== KIND_SAFE_GUARD) return { address: guard, isLatch: false, boundSafe: null, keyHash: null };
  const [safe, keyHash] = await Promise.all([
    pc.readContract({ address: guard, abi: latchSafeGuardAbi, functionName: "safe" }) as Promise<Address>,
    pc.readContract({ address: guard, abi: latchSafeGuardAbi, functionName: "keyHash" }) as Promise<Hex>,
  ]);
  return { address: guard, isLatch: true, boundSafe: getAddress(safe), keyHash };
}

/** Reads a Safe. Throws when the address does not answer VERSION(), getThreshold() and getOwners() like a Safe. */
export async function readSafe(network: NetworkName, address: Address): Promise<SafeState> {
  const pc = publicClient(network);
  let version: string, threshold: bigint, owners: readonly Address[], nonce: bigint;
  try {
    [version, threshold, owners, nonce] = await Promise.all([
      pc.readContract({ address, abi: safeAbi, functionName: "VERSION" }),
      pc.readContract({ address, abi: safeAbi, functionName: "getThreshold" }),
      pc.readContract({ address, abi: safeAbi, functionName: "getOwners" }),
      pc.readContract({ address, abi: safeAbi, functionName: "nonce" }),
    ]);
  } catch {
    throw new Error(`No Safe at this address on ${network}: it does not answer VERSION(), getThreshold() and getOwners().`);
  }
  const [mods, slot] = await Promise.all([
    pc.readContract({ address, abi: safeAbi, functionName: "getModulesPaginated", args: [SENTINEL, BigInt(10)] }).catch(() => null),
    pc.getStorageAt({ address, slot: GUARD_SLOT }),
  ]);
  const guardAddr = slot && BigInt(slot) !== BigInt(0) ? getAddress(`0x${slot.slice(-40)}`) : null;
  return {
    address: getAddress(address),
    version,
    threshold: Number(threshold),
    owners: owners.map((o) => getAddress(o)),
    nonce,
    modules: mods ? mods[0].map((m) => getAddress(m)) : [],
    moreModules: !!mods && mods[1] !== SENTINEL && mods[1] !== zeroAddress,
    guard: guardAddr ? await readGuard(network, guardAddr) : null,
  };
}

/** The Safe's own hash of a transaction with zero gas fields, at `nonce` (what the owners sign). */
export function readSafeTxHash(network: NetworkName, safe: Address, tx: { to: Address; value: bigint; data: Hex; operation: 0 | 1 }, nonce: bigint) {
  return publicClient(network).readContract({
    address: safe,
    abi: safeAbi,
    functionName: "getTransactionHash",
    args: [tx.to, tx.value, tx.data, tx.operation, BigInt(0), BigInt(0), BigInt(0), zeroAddress, zeroAddress, nonce],
  }) as Promise<Hex>;
}
