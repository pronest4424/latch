// Authority Inspector: follows who can change a contract, down to the keys at the bottom, and marks which of those
// keys are ECDSA (breakable by a large quantum computer) and which are post-quantum (Latch).
// Read-only; every value comes from RPC calls against Robinhood Chain.
import {
  createPublicClient,
  fallback,
  getAddress,
  http,
  isAddress,
  keccak256,
  stringToBytes,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { CHAINS, rpcUrls, type NetworkName } from "../latch/chains";

export type NodeKind =
  | "eoa"
  | "safe"
  | "latch-account"
  | "latch-hybrid"
  | "latch-controller"
  | "timelock"
  | "proxy-admin"
  | "contract"
  | "renounced";

export type Exposure = "pq" | "ecdsa-exposed" | "ecdsa-hidden" | "inherits" | "none" | "unknown";

export type AuthorityNode = {
  address: Address;
  kind: NodeKind;
  label: string;
  exposure: Exposure;
  detail: string[];
  /** For EOAs: transactions sent. >0 means the public key is already on-chain. */
  txCount?: number;
  balanceWei?: string;
};

export type AuthorityEdge = { from: Address; to: Address; power: string };

export type Finding = { level: "critical" | "high" | "medium" | "info"; title: string; text: string };

/** Extra facts about the target contract (added later; optional so stored reports stay valid). */
export type ContractMeta = {
  codeSize: number;
  implementation?: Address;
  token?: { name: string | null; symbol: string | null; decimals: number | null; totalSupply: string | null };
  /** paused() result when the contract is Pausable. */
  paused?: boolean;
};

export type InspectResult = {
  network: NetworkName;
  chainId: number;
  target: Address;
  checkedAt: string;
  block: string;
  nodes: AuthorityNode[];
  edges: AuthorityEdge[];
  findings: Finding[];
  /** 0 (all authority behind PQ keys or none) … 100 (one exposed ECDSA key controls everything). */
  score: number;
  summary: string;
  meta?: ContractMeta;
};

const SLOT_IMPL = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
const SLOT_ADMIN = "0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103";
const SLOT_BEACON = "0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50";

const KIND_ACCOUNT = keccak256(stringToBytes("latch.account.v1"));
const KIND_HYBRID = keccak256(stringToBytes("latch.hybrid.v1"));
const KIND_CONTROLLER = keccak256(stringToBytes("latch.controller.v1"));

const DEFAULT_ADMIN_ROLE = ("0x" + "00".repeat(32)) as Hex;

const abi = {
  addr: (name: string) => [{ type: "function", name, stateMutability: "view", inputs: [], outputs: [{ type: "address" }] }] as const,
  u256: (name: string) => [{ type: "function", name, stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] }] as const,
  b32: (name: string) => [{ type: "function", name, stateMutability: "view", inputs: [], outputs: [{ type: "bytes32" }] }] as const,
  str: (name: string) => [{ type: "function", name, stateMutability: "view", inputs: [], outputs: [{ type: "string" }] }] as const,
  owners: [{ type: "function", name: "getOwners", stateMutability: "view", inputs: [], outputs: [{ type: "address[]" }] }] as const,
  supports: [
    { type: "function", name: "supportsInterface", stateMutability: "view", inputs: [{ type: "bytes4" }], outputs: [{ type: "bool" }] },
  ] as const,
  roleCount: [
    { type: "function", name: "getRoleMemberCount", stateMutability: "view", inputs: [{ type: "bytes32" }], outputs: [{ type: "uint256" }] },
  ] as const,
  roleMember: [
    {
      type: "function",
      name: "getRoleMember",
      stateMutability: "view",
      inputs: [{ type: "bytes32" }, { type: "uint256" }],
      outputs: [{ type: "address" }],
    },
  ] as const,
  hasRole: [
    {
      type: "function",
      name: "hasRole",
      stateMutability: "view",
      inputs: [{ type: "bytes32" }, { type: "address" }],
      outputs: [{ type: "bool" }],
    },
  ] as const,
};

/** Single-address roles we look for, with what they usually let the holder do. */
const ROLE_GETTERS: { fn: string; power: string }[] = [
  { fn: "owner", power: "owner (onlyOwner functions)" },
  { fn: "pendingOwner", power: "pending owner (can accept ownership)" },
  { fn: "admin", power: "admin" },
  { fn: "governance", power: "governance" },
  { fn: "guardian", power: "guardian" },
  { fn: "pauser", power: "pauser" },
  { fn: "minter", power: "minter" },
  { fn: "treasury", power: "treasury" },
  { fn: "feeRecipient", power: "fee recipient" },
];

export function clientFor(network: NetworkName): PublicClient {
  return createPublicClient({ chain: CHAINS[network], transport: fallback(rpcUrls(network).map((u) => http(u, { timeout: 12_000, retryCount: 1 }))) });
}

function slotToAddress(v: Hex | undefined): Address | null {
  if (!v || BigInt(v) === BigInt(0)) return null;
  return getAddress(("0x" + v.slice(-40)) as Hex);
}

async function tryRead<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch {
    return null;
  }
}

export async function inspect(network: NetworkName, rawTarget: string, client = clientFor(network)): Promise<InspectResult> {
  if (!isAddress(rawTarget)) throw new Error("Not an address");
  const target = getAddress(rawTarget);
  const nodes = new Map<Address, AuthorityNode>();
  let meta: ContractMeta | undefined = undefined;
  const edges: AuthorityEdge[] = [];
  const findings: Finding[] = [];
  const block = await client.getBlockNumber();

  const read = <T>(address: Address, a: readonly unknown[], functionName: string, args: unknown[] = []) =>
    tryRead(client.readContract({ address, abi: a as never, functionName, args } as never) as Promise<T>);

  async function classify(address: Address, depth: number): Promise<AuthorityNode> {
    const known = nodes.get(address);
    if (known) return known;
    if (address === zeroAddress) {
      const n: AuthorityNode = { address, kind: "renounced", label: "Nobody (renounced)", exposure: "none", detail: ["Address zero: this power was given up."] };
      nodes.set(address, n);
      return n;
    }
    const [code, txCount, balance] = await Promise.all([
      client.getCode({ address }).catch(() => undefined),
      client.getTransactionCount({ address }).catch(() => 0),
      client.getBalance({ address }).catch(() => BigInt(0)),
    ]);
    const node: AuthorityNode = {
      address,
      kind: "contract",
      label: "Contract",
      exposure: "unknown",
      detail: [],
      balanceWei: balance.toString(),
    };
    nodes.set(address, node);

    // EIP-7702 delegated EOAs carry 0xef0100 code but are still ECDSA keys.
    const isEoa = !code || code === "0x" || code.startsWith("0xef0100");
    if (isEoa) {
      node.kind = "eoa";
      node.label = code?.startsWith("0xef0100") ? "Wallet key (EIP-7702 delegated)" : "Wallet key (EOA)";
      node.txCount = txCount;
      node.exposure = txCount > 0 ? "ecdsa-exposed" : "ecdsa-hidden";
      node.detail.push(
        txCount > 0
          ? `Has sent ${txCount} transaction${txCount === 1 ? "" : "s"}, so its secp256k1 public key is already public on-chain.`
          : "Has never sent a transaction: only the address (a hash of the key) is public, until its first transaction.",
      );
      return node;
    }

    const kind = await read<Hex>(address, abi.b32("latchKind"), "latchKind");
    if (kind === KIND_ACCOUNT || kind === KIND_HYBRID || kind === KIND_CONTROLLER) {
      node.kind = kind === KIND_ACCOUNT ? "latch-account" : kind === KIND_HYBRID ? "latch-hybrid" : "latch-controller";
      node.label =
        kind === KIND_ACCOUNT ? "Latch account (ML-DSA-44)" : kind === KIND_HYBRID ? "Latch hybrid (ML-DSA + SLH-DSA)" : "Latch controller (timelocked, ML-DSA-44)";
      node.exposure = "pq";
      if (kind === KIND_CONTROLLER) {
        const delay = await read<bigint>(address, abi.u256("delay"), "delay");
        if (delay != null) node.detail.push(`Every change waits ${formatDelay(Number(delay))} in public before it can run.`);
      }
      node.detail.push("Only a post-quantum signature moves this; the wallet that sends the transaction only pays gas.");
      return node;
    }

    // Gnosis Safe / Safe{Wallet}
    const safeOwners = await read<Address[]>(address, abi.owners, "getOwners");
    const threshold = safeOwners ? await read<bigint>(address, abi.u256("getThreshold"), "getThreshold") : null;
    if (safeOwners && threshold != null) {
      node.kind = "safe";
      node.label = `Safe multisig (${threshold} of ${safeOwners.length})`;
      node.exposure = "inherits";
      node.detail.push(`Needs ${threshold} of ${safeOwners.length} owner signatures. Each owner signs with its own key.`);
      if (depth < 4) {
        for (const o of safeOwners.slice(0, 12)) {
          await classify(getAddress(o), depth + 1);
          edges.push({ from: getAddress(o), to: address, power: "Safe owner" });
        }
      }
      return node;
    }

    // OpenZeppelin TimelockController
    const minDelay = await read<bigint>(address, abi.u256("getMinDelay"), "getMinDelay");
    if (minDelay != null) {
      node.kind = "timelock";
      node.label = `Timelock (${formatDelay(Number(minDelay))})`;
      node.exposure = "inherits";
      node.detail.push(`Changes wait ${formatDelay(Number(minDelay))}, but proposers and executors still sign with their own keys.`);
      const PROPOSER = keccak256(stringToBytes("PROPOSER_ROLE"));
      await collectRoleMembers(address, PROPOSER, "proposer", depth);
      await collectRoleMembers(address, DEFAULT_ADMIN_ROLE, "timelock admin", depth);
      return node;
    }

    const name = await read<string>(address, abi.str("name"), "name");
    if (name) node.label = `${name}`;
    return node;
  }

  async function collectRoleMembers(contract: Address, role: Hex, power: string, depth: number) {
    const count = await read<bigint>(contract, abi.roleCount, "getRoleMemberCount", [role]);
    if (count == null) return false;
    const n = Number(count > BigInt(10) ? BigInt(10) : count);
    for (let i = 0; i < n; i++) {
      const m = await read<Address>(contract, abi.roleMember, "getRoleMember", [role, BigInt(i)]);
      if (!m) continue;
      const a = getAddress(m);
      if (depth < 4) await expand(a, depth + 1);
      edges.push({ from: a, to: contract, power });
    }
    return true;
  }

  /** Classify an address and, if it is itself a contract with an owner, follow that owner too. */
  async function expand(address: Address, depth: number) {
    const n = await classify(address, depth);
    if (n.kind === "contract" || n.kind === "proxy-admin") {
      if (depth >= 4) return;
      const owner = await read<Address>(address, abi.addr("owner"), "owner");
      if (owner) {
        const o = getAddress(owner);
        if (n.kind === "contract" && depth > 0) {
          n.kind = "proxy-admin";
          n.label = n.label === "Contract" ? "Owned contract" : n.label;
          n.exposure = "inherits";
        }
        await expand(o, depth + 1);
        edges.push({ from: o, to: address, power: "owner" });
      }
    }
  }

  // --- the target itself
  const targetCode = await client.getCode({ address: target }).catch(() => undefined);
  if (!targetCode || targetCode === "0x") {
    const n = await classify(target, 0);
    findings.push({
      level: "info",
      title: "This is a wallet, not a contract",
      text: n.exposure === "ecdsa-exposed" ? "Its key is ECDSA and already public. Funds here rely on secp256k1 alone." : "Its key is ECDSA; the public key is not on-chain yet.",
    });
    return finish();
  }

  meta = { codeSize: (targetCode.length - 2) / 2 };
  const root = await classify(target, 0);
  root.label = root.label === "Contract" ? "Target contract" : root.label;
  if (root.kind === "latch-account" || root.kind === "latch-hybrid" || root.kind === "latch-controller") return finish();

  // Proxy slots
  const [implSlot, adminSlot, beaconSlot] = await Promise.all([
    client.getStorageAt({ address: target, slot: SLOT_IMPL }).catch(() => undefined),
    client.getStorageAt({ address: target, slot: SLOT_ADMIN }).catch(() => undefined),
    client.getStorageAt({ address: target, slot: SLOT_BEACON }).catch(() => undefined),
  ]);
  const impl = slotToAddress(implSlot);
  const proxyAdmin = slotToAddress(adminSlot);
  const beacon = slotToAddress(beaconSlot);
  if (impl) {
    root.detail.push(`Upgradeable proxy (EIP-1967). Logic lives at ${impl}.`);
    meta.implementation = impl;
  }
  if (beacon) root.detail.push(`Beacon proxy. Beacon at ${beacon}.`);
  if (proxyAdmin) {
    await expand(proxyAdmin, 1);
    const pa = nodes.get(proxyAdmin);
    if (pa && pa.kind === "proxy-admin") pa.label = "ProxyAdmin";
    edges.push({ from: proxyAdmin, to: target, power: "upgrade (replace all code)" });
  } else if (impl) {
    // UUPS: upgrades are authorised inside the logic, usually by owner().
    root.detail.push("No admin slot: likely UUPS, where the owner/admin authorises upgrades.");
  }
  if (beacon) {
    await expand(beacon, 1);
    edges.push({ from: beacon, to: target, power: "beacon (chooses the code)" });
  }

  for (const g of ROLE_GETTERS) {
    const a = await read<Address>(target, abi.addr(g.fn), g.fn);
    if (!a) continue;
    const addr = getAddress(a);
    if (addr === zeroAddress && g.fn !== "owner") continue;
    await expand(addr, 1);
    edges.push({ from: addr, to: target, power: g.power + (impl && !proxyAdmin && g.fn === "owner" ? " + upgrades" : "") });
  }

  // AccessControl
  const isAC = await read<boolean>(target, abi.supports, "supportsInterface", ["0x7965db0b"]);
  if (isAC) {
    root.detail.push("Uses role-based access control (AccessControl).");
    const enumerable = await collectRoleMembers(target, DEFAULT_ADMIN_ROLE, "DEFAULT_ADMIN_ROLE (grants every role)", 1);
    if (!enumerable) {
      findings.push({
        level: "info",
        title: "Role holders are not enumerable",
        text: "The contract does not list its role members, so role holders could only be found from past RoleGranted events. Check them with the explorer or the CLI.",
      });
    }
  }

  // ERC-20 metadata and Pausable state (best effort; absent getters stay null).
  const [tName, tSymbol, tDecimals, tSupply, paused] = await Promise.all([
    read<string>(target, abi.str("name"), "name"),
    read<string>(target, abi.str("symbol"), "symbol"),
    read<number>(target, [{ type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] }], "decimals"),
    read<bigint>(target, abi.u256("totalSupply"), "totalSupply"),
    read<boolean>(target, [{ type: "function", name: "paused", stateMutability: "view", inputs: [], outputs: [{ type: "bool" }] }], "paused"),
  ]);
  if (tSymbol != null && tDecimals != null && tSupply != null) {
    meta.token = { name: tName, symbol: tSymbol, decimals: Number(tDecimals), totalSupply: tSupply.toString() };
  }
  if (paused != null) {
    meta.paused = paused;
    root.detail.push(paused ? "Pausable, and paused right now." : "Pausable: whoever holds the pause power can freeze it.");
    if (paused) findings.push({ level: "info", title: "The contract is paused", text: "paused() returns true at this block." });
  }

  return finish();

  function finish(): InspectResult {
    const list = [...nodes.values()];
    const ecdsaRoots = list.filter((n) => n.kind === "eoa");
    const exposed = ecdsaRoots.filter((n) => n.exposure === "ecdsa-exposed");
    const pq = list.filter((n) => n.exposure === "pq");
    const hasUpgrade = edges.some((e) => e.to === target && e.power.startsWith("upgrade"));
    const holdsValue = list.some((n) => n.balanceWei && BigInt(n.balanceWei) > BigInt(0));

    for (const n of exposed) {
      const powers = edges.filter((e) => e.from === n.address).map((e) => e.power);
      findings.push({
        level: hasUpgrade || powers.some((p) => p.startsWith("owner") || p.includes("ADMIN")) ? "critical" : "high",
        title: `ECDSA key with a public key on-chain: ${short(n.address)}`,
        text: `Holds ${powers.join(", ") || "authority"}. Anyone who can solve elliptic-curve discrete logs (Shor's algorithm on a large enough quantum computer) could derive this key from data that is public today.`,
      });
    }
    for (const n of ecdsaRoots.filter((x) => x.exposure === "ecdsa-hidden")) {
      findings.push({
        level: "medium",
        title: `ECDSA key not yet exposed: ${short(n.address)}`,
        text: "Safe until it sends its first transaction, which publishes the public key. Move its power before it ever signs.",
      });
    }
    if (list.some((n) => n.kind === "safe")) {
      findings.push({
        level: "info",
        title: "Multisig does not change the maths",
        text: "A Safe raises the number of keys an attacker needs, but every owner key is still ECDSA.",
      });
    }
    if (pq.length && !ecdsaRoots.length) {
      findings.push({ level: "info", title: "All authority sits behind post-quantum keys", text: "No ECDSA key found at the bottom of any path we could follow." });
    }

    let score = 0;
    if (ecdsaRoots.length) {
      score = 40 + Math.min(30, exposed.length * 15) + (hasUpgrade ? 20 : 0) + (holdsValue ? 10 : 0);
      if (ecdsaRoots.every((n) => n.exposure === "ecdsa-hidden")) score -= 25;
    }
    score = Math.max(0, Math.min(100, score));

    const summary = !ecdsaRoots.length
      ? pq.length
        ? "Every authority path ends in a post-quantum key."
        : "No key-held authority found (no owner, admin or roles we can read)."
      : `${ecdsaRoots.length} ECDSA key${ecdsaRoots.length === 1 ? "" : "s"} at the bottom of the authority graph, ${exposed.length} with ${exposed.length === 1 ? "its" : "their"} public key already on-chain.`;

    return {
      network,
      chainId: CHAINS[network].id,
      target,
      checkedAt: new Date().toISOString(),
      block: block.toString(),
      nodes: list,
      edges,
      findings: findings.sort((a, b) => rank(a.level) - rank(b.level)),
      score,
      summary,
      ...(meta ? { meta } : {}),
    };
  }
}

const rank = (l: Finding["level"]) => ({ critical: 0, high: 1, medium: 2, info: 3 })[l];

export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export function formatDelay(seconds: number) {
  if (seconds % 86400 === 0) return `${seconds / 86400} day${seconds === 86400 ? "" : "s"}`;
  if (seconds % 3600 === 0) return `${seconds / 3600} hour${seconds === 3600 ? "" : "s"}`;
  if (seconds % 60 === 0) return `${seconds / 60} min`;
  return `${seconds} s`;
}
