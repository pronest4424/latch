"use client";
// Reads of Latch accounts and controllers from the browser (public RPC). No keys involved.
import { keccak256, parseEventLogs, stringToBytes, type Address, type Hex, type Log } from "viem";
import { latchControllerV2Abi } from "@/contracts/abis";
import { accountAbi, controllerAbi, hybridAbi, zkAccountAbi } from "../latch/abi";
import type { NetworkName } from "../latch/chains";
import { publicClient } from "./wallet";

export const KIND = {
  account: keccak256(stringToBytes("latch.account.v1")),
  hybrid: keccak256(stringToBytes("latch.hybrid.v1")),
  zk: keccak256(stringToBytes("latch.zkaccount.v1")),
  controller: keccak256(stringToBytes("latch.controller.v1")),
} as const;

export type AccountKind = "account" | "hybrid" | "zk";

export type LatchKind = keyof typeof KIND;

export async function readKind(network: NetworkName, address: Address): Promise<LatchKind | null> {
  try {
    const k = (await publicClient(network).readContract({ address, abi: accountAbi, functionName: "latchKind" })) as Hex;
    return (Object.entries(KIND).find(([, v]) => v === k)?.[0] as LatchKind) ?? null;
  } catch {
    return null;
  }
}

export type AccountState = {
  kind: AccountKind;
  balance: bigint;
  nonce: bigint;
  dailyLimit: bigint;
  spentToday: bigint;
  remainingToday: bigint;
  pendingLimit: bigint;
  pendingLimitEta: number;
  guardian: Address;
  recoveryDelay: number;
  pendingRecoveryKeyHash: Hex;
  recoveryEta: number;
  keyHash: Hex;
  publicKey: Hex;
  slhPublicKey?: Hex;
  /** ZK accounts only: whether executeWithProof is accepted, and the proof verifier it uses. */
  proofsEnabled?: boolean;
  proofVerifier?: Address;
};

export async function readAccount(network: NetworkName, address: Address, kind: AccountKind): Promise<AccountState> {
  const pc = publicClient(network);
  const abi = kind === "hybrid" ? hybridAbi : accountAbi;
  const [state, balance, remaining, keyHash, publicKey, slh, zk] = await Promise.all([
    pc.readContract({ address, abi, functionName: "accountState" }) as Promise<readonly [bigint, bigint, bigint, bigint, bigint, Address, bigint, Hex, bigint]>,
    pc.getBalance({ address }),
    pc.readContract({ address, abi, functionName: "remainingToday" }) as Promise<bigint>,
    pc.readContract({ address, abi, functionName: "keyHash" }) as Promise<Hex>,
    pc.readContract({ address, abi, functionName: "publicKey" }) as Promise<Hex>,
    kind === "hybrid" ? (pc.readContract({ address, abi: hybridAbi, functionName: "slhPublicKey" }) as Promise<Hex>) : Promise.resolve(undefined),
    kind === "zk"
      ? Promise.all([
          pc.readContract({ address, abi: zkAccountAbi, functionName: "proofsEnabled" }) as Promise<boolean>,
          pc.readContract({ address, abi: zkAccountAbi, functionName: "proofVerifier" }) as Promise<Address>,
        ])
      : Promise.resolve(undefined),
  ]);
  const [nonce, dailyLimit, spentToday, pendingLimit, pendingLimitEta, guardian, recoveryDelay, pendingRecoveryKeyHash, recoveryEta] = state;
  return {
    kind,
    balance,
    nonce,
    dailyLimit,
    spentToday,
    remainingToday: remaining,
    pendingLimit,
    pendingLimitEta: Number(pendingLimitEta),
    guardian,
    recoveryDelay: Number(recoveryDelay),
    pendingRecoveryKeyHash,
    recoveryEta: Number(recoveryEta),
    keyHash,
    publicKey,
    slhPublicKey: slh,
    ...(zk ? { proofsEnabled: zk[0], proofVerifier: zk[1] } : {}),
  };
}

export type ControllerState = { balance: bigint; nonce: bigint; delay: number; keyHash: Hex; grace: number };

export async function readController(network: NetworkName, address: Address): Promise<ControllerState> {
  const pc = publicClient(network);
  const [[nonce, delay, keyHash], balance, grace] = await Promise.all([
    pc.readContract({ address, abi: controllerAbi, functionName: "controllerState" }) as Promise<readonly [bigint, bigint, Hex]>,
    pc.getBalance({ address }),
    pc.readContract({ address, abi: controllerAbi, functionName: "GRACE" }) as Promise<bigint>,
  ]);
  return { nonce, delay: Number(delay), keyHash, balance, grace: Number(grace) };
}

/** Break-glass state of a LatchControllerV2, or null for a v1 controller (which has no coldKeyHash()). */
export type ControllerV2State = { coldKeyHash: Hex; coldKeyOn: boolean; breakGlassNonce: bigint };

export async function readControllerV2(network: NetworkName, address: Address): Promise<ControllerV2State | null> {
  const pc = publicClient(network);
  let coldKeyHash: Hex;
  try {
    coldKeyHash = (await pc.readContract({ address, abi: latchControllerV2Abi, functionName: "coldKeyHash" })) as Hex;
  } catch {
    return null;
  }
  const breakGlassNonce = (await pc.readContract({ address, abi: latchControllerV2Abi, functionName: "breakGlassNonce" })) as bigint;
  return { coldKeyHash, coldKeyOn: BigInt(coldKeyHash) !== BigInt(0), breakGlassNonce };
}

/** Scans logs backwards in chunks (public RPCs cap the range), newest first. */
export async function scanLogs(network: NetworkName, address: Address, opts: { fromBlock?: bigint; maxBlocks?: bigint; chunk?: bigint } = {}) {
  const pc = publicClient(network);
  const head = await pc.getBlockNumber();
  const chunk = opts.chunk ?? BigInt(1_000_000);
  // ~4 blocks/s on Robinhood Chain: 10M blocks is about a month.
  const max = opts.maxBlocks ?? BigInt(10_000_000);
  const floor = opts.fromBlock ?? (head > max ? head - max : BigInt(0));
  const out: Log[] = [];
  for (let to = head; to >= floor; to -= chunk) {
    const from = to - chunk + BigInt(1) > floor ? to - chunk + BigInt(1) : floor;
    try {
      out.push(...(await pc.getLogs({ address, fromBlock: from, toBlock: to })));
    } catch {
      // A too-wide range on a strict RPC: retry in tenths once.
      const step = chunk / BigInt(10);
      for (let t = to; t >= from; t -= step) {
        const f = t - step + BigInt(1) > from ? t - step + BigInt(1) : from;
        out.push(...(await pc.getLogs({ address, fromBlock: f, toBlock: t }).catch(() => [])));
      }
    }
    if (from === floor) break;
  }
  return out.sort((a, b) => Number((b.blockNumber ?? BigInt(0)) - (a.blockNumber ?? BigInt(0))) || (b.logIndex ?? 0) - (a.logIndex ?? 0));
}

export type ActivityRow = { block: bigint; tx: Hex; event: string; args: Record<string, unknown> };

export async function readActivity(network: NetworkName, address: Address, kind: LatchKind, fromBlock?: bigint): Promise<ActivityRow[]> {
  const logs = await scanLogs(network, address, { fromBlock });
  // The v2 controller ABI holds every v1 event plus ColdKeySet and BreakGlassPauseExecuted.
  const abi = kind === "controller" ? latchControllerV2Abi : kind === "hybrid" ? hybridAbi : kind === "zk" ? zkAccountAbi : accountAbi;
  return parseEventLogs({ abi, logs, strict: false }).map((l) => ({
    block: l.blockNumber!,
    tx: l.transactionHash!,
    event: l.eventName as string,
    args: (l.args ?? {}) as Record<string, unknown>,
  }));
}

export type QueuedOp = {
  opId: Hex;
  target: Address;
  value: bigint;
  data: Hex;
  salt: Hex;
  eta: number;
  status: "waiting" | "ready" | "expired" | "done" | "cancelled";
  queuedTx: Hex;
};

/** Rebuilds the controller's queue from its Queued/Executed/Cancelled events, checked against getOp(). */
export async function readQueue(network: NetworkName, controller: Address, grace: number, fromBlock?: bigint): Promise<QueuedOp[]> {
  const rows = await readActivity(network, controller, "controller", fromBlock);
  const pc = publicClient(network);
  const now = Math.floor(Date.now() / 1000);
  const queued = rows.filter((r) => r.event === "Queued");
  return Promise.all(
    queued.map(async (r) => {
      const a = r.args as { opId: Hex; target: Address; value: bigint; data: Hex; salt: Hex; eta: bigint };
      const [st, eta] = (await pc.readContract({ address: controller, abi: controllerAbi, functionName: "getOp", args: [a.opId] })) as readonly [number, bigint];
      const e = Number(eta);
      const status: QueuedOp["status"] =
        st === 2 ? "done" : st === 3 ? "cancelled" : now < e ? "waiting" : now < e + grace ? "ready" : "expired";
      return { opId: a.opId, target: a.target, value: a.value, data: a.data, salt: a.salt, eta: e, status, queuedTx: r.tx };
    }),
  );
}

export function toCsv(rows: Record<string, unknown>[]) {
  if (!rows.length) return "";
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cell = (v: unknown) => {
    const s = typeof v === "bigint" ? v.toString() : typeof v === "object" && v !== null ? JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)) : String(v ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n");
}

export function download(name: string, text: string, type = "text/plain") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}
