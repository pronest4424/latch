import "server-only";
// Reads one Latch account or controller for the public status page. Read-only: chain RPC plus the explorer's log API.
import { decodeEventLog, getAddress, type Address, type Hex, type Log } from "viem";
import { clientFor } from "@/lib/inspect/inspect";
import { CHAINS, type NetworkName } from "@/lib/latch/chains";
import { accountEvents, accountViewsAbi, controllerEvents, controllerViewsAbi, kindOf, type LatchKind } from "@/lib/latch/views";

export type EventRow = { name: string; block: bigint; tx: Hex | null; args: Record<string, unknown> };
export type LogSource = { kind: "explorer" } | { kind: "rpc"; from: bigint; to: bigint } | { kind: "none"; error: string };

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e)).split("\n")[0].slice(0, 160);

type ExplorerLog = { address: string; topics: (string | null)[]; data: string; blockNumber: string; transactionHash: string; logIndex: string };

async function fetchLogs(network: NetworkName, address: Address): Promise<{ logs: Pick<Log, "topics" | "data" | "blockNumber" | "transactionHash">[]; source: LogSource }> {
  // 1. The explorer's Etherscan-style API holds the whole history in one call.
  try {
    const url = `${CHAINS[network].blockExplorers.default.url}/api?module=logs&action=getLogs&fromBlock=0&toBlock=latest&address=${address}`;
    const ctrl = AbortSignal.timeout(8000);
    const r = await fetch(url, { signal: ctrl, headers: { accept: "application/json" }, cache: "no-store" });
    const j = (await r.json()) as { status?: string; message?: string; result?: ExplorerLog[] | string };
    if (Array.isArray(j.result)) {
      return {
        source: { kind: "explorer" },
        logs: j.result.map((l) => ({
          topics: l.topics.filter((t): t is string => !!t) as [Hex, ...Hex[]],
          data: l.data as Hex,
          blockNumber: BigInt(l.blockNumber),
          transactionHash: l.transactionHash as Hex,
        })),
      };
    }
  } catch {
    // fall through to the RPC
  }
  // 2. A bounded RPC range. Public RPCs often cap getLogs ranges, so try a wide range, then a narrow one.
  const client = clientFor(network);
  try {
    const head = await client.getBlockNumber();
    let lastErr = "";
    for (const span of [BigInt(20_000), BigInt(99)]) {
      const from = head > span ? head - span : BigInt(0);
      try {
        const logs = await client.getLogs({ address, fromBlock: from, toBlock: head });
        return { logs, source: { kind: "rpc", from, to: head } };
      } catch (e) {
        lastErr = errMsg(e);
      }
    }
    return { logs: [], source: { kind: "none", error: lastErr } };
  } catch (e) {
    return { logs: [], source: { kind: "none", error: errMsg(e) } };
  }
}

function decode(logs: Awaited<ReturnType<typeof fetchLogs>>["logs"], abi: readonly unknown[]): EventRow[] {
  const out: EventRow[] = [];
  for (const l of logs) {
    try {
      const d = decodeEventLog({ abi: abi as never, data: l.data, topics: l.topics as [Hex, ...Hex[]] }) as unknown as { eventName: string; args: Record<string, unknown> };
      out.push({ name: d.eventName, block: l.blockNumber ?? BigInt(0), tx: l.transactionHash ?? null, args: d.args });
    } catch {
      // another event of the contract
    }
  }
  return out.sort((a, b) => (a.block === b.block ? 0 : a.block > b.block ? -1 : 1));
}

export type AccountRead = {
  nonce: bigint;
  dailyLimit: bigint;
  spentToday: bigint;
  remainingToday: bigint | null;
  pendingLimit: bigint;
  pendingLimitEta: bigint;
  guardian: Address;
  recoveryDelay: bigint;
  pendingRecoveryKeyHash: Hex;
  recoveryEta: bigint;
  keyHash: Hex | null;
  slhPublicKey: Hex | null;
};

export type ControllerOp = { opId: Hex; target: Address; value: bigint; data: Hex; eta: bigint; status: "queued" | "done" | "cancelled" | "unset"; block: bigint; tx: Hex | null };

export type ReadResult = {
  network: NetworkName;
  address: Address;
  block: bigint;
  chainTime: bigint;
  hasCode: boolean;
  balance: bigint;
  kind: LatchKind | null;
  account?: AccountRead;
  controller?: { nonce: bigint; delay: bigint; keyHash: Hex; ops: ControllerOp[] };
  events: EventRow[];
  logSource: LogSource | null;
  error?: string;
};

export async function readLatch(network: NetworkName, raw: string, wanted: LatchKind): Promise<ReadResult> {
  const address = getAddress(raw);
  const client = clientFor(network);
  const [block, code, balance] = await Promise.all([client.getBlock({ blockTag: "latest" }), client.getCode({ address }), client.getBalance({ address })]);
  const base: ReadResult = {
    network,
    address,
    block: block.number ?? BigInt(0),
    chainTime: block.timestamp,
    hasCode: !!code && code !== "0x",
    balance,
    kind: null,
    events: [],
    logSource: null,
  };
  if (!base.hasCode) return base;

  const tag = await client.readContract({ address, abi: accountViewsAbi, functionName: "latchKind" }).catch(() => null);
  base.kind = kindOf(tag);
  if (base.kind !== wanted) return base;

  if (wanted === "controller") {
    const [nonce, delay, keyHash] = await client.readContract({ address, abi: controllerViewsAbi, functionName: "controllerState" });
    const { logs, source } = await fetchLogs(network, address);
    const events = decode(logs, Object.values(controllerEvents));
    const queued = events.filter((e) => e.name === "Queued").slice(0, 20);
    const statuses = await Promise.all(
      queued.map((q) => client.readContract({ address, abi: controllerViewsAbi, functionName: "getOp", args: [q.args.opId as Hex] }).catch(() => null)),
    );
    const names = ["unset", "queued", "done", "cancelled"] as const;
    const ops: ControllerOp[] = queued.map((q, i) => ({
      opId: q.args.opId as Hex,
      target: q.args.target as Address,
      value: q.args.value as bigint,
      data: q.args.data as Hex,
      eta: BigInt(q.args.eta as bigint),
      status: statuses[i] ? names[Number(statuses[i]![0])] ?? "unset" : "unset",
      block: q.block,
      tx: q.tx,
    }));
    return { ...base, controller: { nonce, delay: BigInt(delay), keyHash, ops }, events: events.slice(0, 30), logSource: source };
  }

  const st = await client.readContract({ address, abi: accountViewsAbi, functionName: "accountState" });
  const [remaining, keyHash, slh] = await Promise.all([
    client.readContract({ address, abi: accountViewsAbi, functionName: "remainingToday" }).catch(() => null),
    client.readContract({ address, abi: accountViewsAbi, functionName: "keyHash" }).catch(() => null),
    wanted === "hybrid" ? client.readContract({ address, abi: accountViewsAbi, functionName: "slhPublicKey" }).catch(() => null) : Promise.resolve(null),
  ]);
  const { logs, source } = await fetchLogs(network, address);
  const events = decode(logs, Object.values(accountEvents));
  return {
    ...base,
    account: {
      nonce: st[0],
      dailyLimit: st[1],
      spentToday: st[2],
      remainingToday: remaining,
      pendingLimit: st[3],
      pendingLimitEta: BigInt(st[4]),
      guardian: st[5],
      recoveryDelay: BigInt(st[6]),
      pendingRecoveryKeyHash: st[7],
      recoveryEta: BigInt(st[8]),
      keyHash,
      slhPublicKey: slh,
    },
    events: events.slice(0, 30),
    logSource: source,
  };
}
