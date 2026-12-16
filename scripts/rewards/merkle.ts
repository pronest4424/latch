// OpenZeppelin StandardMerkleTree for leaves of types ["address", "uint256"], written with viem only.
//
// Same algorithm as @openzeppelin/merkle-tree (StandardMerkleTree.of(values, ["address","uint256"])), which
// LatchMerkleDistributor.sol checks with OpenZeppelin's MerkleProof:
//   leaf      = keccak256(keccak256(abi.encode(account, amount)))       (double hash, no 64-byte leaf ambiguity)
//   leaves    sorted ascending by their hash (sortLeaves: true)
//   tree      a complete binary tree in an array of BigInt(2)-1 nodes: leaves at the end in reverse sorted order
//             (tree[BigInt(2)-2-i] = sortedLeaf[i]), node i = hashPair(tree[2i+1], tree[2i+2])
//   hashPair  keccak256 of the two children, smaller one first (commutative)
//   proof     sibling hashes from the leaf up to (not including) the root
import { concat, encodeAbiParameters, getAddress, keccak256, type Address, type Hex } from "viem";

export type Allocation = { account: Address; amount: bigint };

export type MerkleTree = {
  root: Hex;
  /** The tree array as built (index 0 = root). */
  tree: Hex[];
  /** Leaf hash and tree index of each account (EIP-55). */
  leaves: Map<Address, { amount: bigint; hash: Hex; index: number }>;
};

const LEAF_TYPES = [{ type: "address" }, { type: "uint256" }] as const;

export function leafHash(account: Address, amount: bigint): Hex {
  return keccak256(keccak256(encodeAbiParameters(LEAF_TYPES, [account, amount])));
}

/** keccak256 hex output is lowercase and fixed-length, so string order is byte order. */
function compareHex(a: Hex, b: Hex): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function hashPair(a: Hex, b: Hex): Hex {
  return compareHex(a, b) <= 0 ? keccak256(concat([a, b])) : keccak256(concat([b, a]));
}

export function buildTree(allocations: Allocation[]): MerkleTree {
  if (allocations.length === 0) throw new Error("merkle: no leaves");
  const seen = new Set<Address>();
  const hashed = allocations.map(({ account, amount }) => {
    const a = getAddress(account);
    if (seen.has(a)) throw new Error(`merkle: duplicate account ${a}`);
    seen.add(a);
    if (amount < BigInt(0) || amount >= BigInt(1) << BigInt(256)) throw new Error(`merkle: amount out of range for ${a}`);
    return { account: a, amount, hash: leafHash(a, amount) };
  });
  hashed.sort((x, y) => compareHex(x.hash, y.hash));

  const n = hashed.length;
  const tree: Hex[] = new Array(2 * n - 1);
  const leaves: MerkleTree["leaves"] = new Map();
  hashed.forEach((l, i) => {
    const index = tree.length - 1 - i;
    tree[index] = l.hash;
    leaves.set(l.account, { amount: l.amount, hash: l.hash, index });
  });
  for (let i = tree.length - 1 - n; i >= 0; i--) tree[i] = hashPair(tree[2 * i + 1], tree[2 * i + 2]);
  return { root: tree[0], tree, leaves };
}

export function getProof(tree: MerkleTree, account: Address): Hex[] {
  const leaf = tree.leaves.get(getAddress(account));
  if (!leaf) throw new Error(`merkle: ${account} is not in the tree`);
  const proof: Hex[] = [];
  let i = leaf.index;
  while (i > 0) {
    proof.push(tree.tree[i % 2 === 1 ? i + 1 : i - 1]);
    i = Math.floor((i - 1) / 2);
  }
  return proof;
}

/** Same check as MerkleProof.verify on-chain. */
export function verifyProof(root: Hex, account: Address, amount: bigint, proof: Hex[]): boolean {
  return proof.reduce<Hex>((h, p) => hashPair(h, p), leafHash(getAddress(account), amount)) === root;
}

/** The input of build-merkle.ts (written by snapshot.ts). Amounts in token base units, as decimal strings. */
export type AllocationsFile = {
  week: number;
  token: string;
  totalAmount: string;
  allocations: Record<string, string>;
  generatedAt?: string;
  [extra: string]: unknown;
};

/** The published week file (rewards/week-XX.json) that /rewards reads and the owner publishes on-chain. */
export type WeekFile = {
  week: number;
  root: Hex;
  token: Address;
  /** Sum of all claims: the `total` to pass to publishWeek. */
  total: string;
  /** The budget the allocations were computed from; budget - total is undistributed dust. */
  totalAmount: string;
  generatedAt: string;
  claims: Record<string, { amount: string; proof: Hex[] }>;
};

const DECIMAL = /^(0|[1-9][0-9]*)$/;

export function parseAmount(v: unknown, what: string): bigint {
  if (typeof v !== "string" || !DECIMAL.test(v)) throw new Error(`${what}: expected a decimal string, got ${JSON.stringify(v)}`);
  return BigInt(v);
}

/** Validates an allocations file and turns it into the week file. Deterministic: same input, same output bytes. */
export function buildWeek(input: AllocationsFile, generatedAt: string): { week: WeekFile; tree: MerkleTree } {
  if (!Number.isSafeInteger(input.week) || input.week < 0) throw new Error("week: expected a non-negative integer");
  const token = getAddress(input.token);
  const budget = parseAmount(input.totalAmount, "totalAmount");
  const allocations: Allocation[] = [];
  for (const [k, v] of Object.entries(input.allocations ?? {})) {
    const amount = parseAmount(v, `allocations[${k}]`);
    if (amount === BigInt(0)) continue; // a zero leaf would only cost a claim's gas
    allocations.push({ account: getAddress(k), amount });
  }
  const total = allocations.reduce((s, a) => s + a.amount, BigInt(0));
  if (total === BigInt(0)) throw new Error("allocations: nothing to distribute");
  if (total > budget) throw new Error(`allocations sum ${total} exceeds totalAmount ${budget}`);
  if (total >= BigInt(1) << BigInt(128)) throw new Error("total does not fit uint128");

  const tree = buildTree(allocations);
  const claims: WeekFile["claims"] = {};
  const sorted = [...allocations].sort((a, b) => compareHex(a.account.toLowerCase() as Hex, b.account.toLowerCase() as Hex));
  for (const a of sorted) {
    const proof = getProof(tree, a.account);
    if (!verifyProof(tree.root, a.account, a.amount, proof)) throw new Error(`self-check failed for ${a.account}`);
    claims[a.account] = { amount: a.amount.toString(), proof };
  }
  return {
    week: { week: input.week, root: tree.root, token, total: total.toString(), totalAmount: budget.toString(), generatedAt, claims },
    tree,
  };
}
