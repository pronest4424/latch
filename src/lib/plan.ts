// Migration planning: from an inspection to a recipe and ordered steps. Pure (no server imports), so the report
// page, the workspace API and the workspace page all build the same plan from the same inspection.
import { encodeFunctionData, formatEther, getAddress, isAddress, type Address, type Hex } from "viem";
import type { AuthorityEdge, AuthorityNode, InspectResult } from "./inspect/inspect";
import type { NetworkName } from "./latch/chains";

export type WorkspaceStatus = "inspected" | "planning" | "ready-to-migrate" | "migration-pending" | "enforced" | "needs-recheck";

export type Workspace = {
  id: string;
  name: string;
  network: NetworkName;
  address: string;
  status: WorkspaceStatus;
  inspectionId: string | null;
  /** The Latch controller or account this workspace hands authority to. */
  controller: string | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
};

export const STATUSES: { key: WorkspaceStatus; label: string; text: string }[] = [
  { key: "inspected", label: "Inspected", text: "We have read who controls it." },
  { key: "planning", label: "Planning", text: "You are choosing a recipe." },
  { key: "ready-to-migrate", label: "Ready to migrate", text: "A Latch controller or account exists for it." },
  { key: "migration-pending", label: "Migration pending", text: "The handover was sent; waiting for a re-inspection." },
  { key: "enforced", label: "Enforced", text: "A re-inspection found no ECDSA key in control." },
  { key: "needs-recheck", label: "Needs recheck", text: "A re-inspection found an ECDSA key in control again." },
];

/** Statuses a person may set by hand. "enforced" and "needs-recheck" only come from a re-inspection. */
export const MANUAL_STATUSES: WorkspaceStatus[] = ["inspected", "planning", "ready-to-migrate", "migration-pending"];

export type RecipeKey = "treasury-account" | "owner-controller" | "role-controller" | "hybrid-account";
export type Recipe = { key: RecipeKey; name: string; summary: string; applicable: boolean; reason: string; href: string };
export type StepStatus = "done" | "ready" | "blocked" | "n/a";
export type PlanStep = {
  key: string;
  title: string;
  detail: string;
  status: StepStatus;
  /** Exact shell commands (latchkit) to run, one per line. */
  commands?: string[];
  /** Transactions to send from the current ECDSA holder: to + calldata. */
  txs?: { from: string; to: string; data: Hex; label: string }[];
  link?: { href: string; label: string };
};
export type Plan = {
  recommended: RecipeKey | null;
  recipes: Recipe[];
  steps: PlanStep[];
  risks: string[];
  ecdsaKeys: number;
  exposedKeys: number;
};

/** Our rule of thumb for "very high value" held by one wallet or Safe: past this, we suggest the hybrid account. */
export const HIGH_VALUE_ETH = 100;

const DEFAULT_ADMIN_ROLE = ("0x" + "00".repeat(32)) as Hex;
const ownableAbi = [
  { type: "function", name: "transferOwnership", stateMutability: "nonpayable", inputs: [{ type: "address", name: "newOwner" }], outputs: [] },
  { type: "function", name: "acceptOwnership", stateMutability: "nonpayable", inputs: [], outputs: [] },
] as const;
const roleAbi = [
  { type: "function", name: "grantRole", stateMutability: "nonpayable", inputs: [{ type: "bytes32" }, { type: "address" }], outputs: [] },
  { type: "function", name: "renounceRole", stateMutability: "nonpayable", inputs: [{ type: "bytes32" }, { type: "address" }], outputs: [] },
] as const;

const PLACEHOLDER = "<controller>";
const isPq = (n?: AuthorityNode) => n?.exposure === "pq";
const isKeyHolder = (n?: AuthorityNode) => !!n && (n.kind === "eoa" || n.kind === "safe" || n.kind === "timelock");

export function buildPlan(
  r: InspectResult,
  ctx: { controller?: string | null; status?: WorkspaceStatus; live: boolean },
): Plan {
  const node = (a: string) => r.nodes.find((n) => n.address.toLowerCase() === a.toLowerCase());
  const target = node(r.target);
  const net: NetworkName = r.network;
  const controller = ctx.controller && isAddress(ctx.controller) ? getAddress(ctx.controller) : null;
  const ecdsa = r.nodes.filter((n) => n.kind === "eoa");
  const exposed = ecdsa.filter((n) => n.exposure === "ecdsa-exposed");
  const clean = ecdsa.length === 0;

  const isWallet = target?.kind === "eoa";
  const isSafe = target?.kind === "safe";
  const valueWei = BigInt(target?.balanceWei ?? "0");
  const highValue = valueWei >= BigInt(HIGH_VALUE_ETH) * BigInt(10) ** BigInt(18);

  // Group edges by (from, to) so one holder with several powers is one handover.
  const ownerEdges = r.edges.filter((e) => (e.power.startsWith("owner") || e.power.startsWith("pending owner")) && isKeyHolder(node(e.from)));
  const roleEdges = r.edges.filter((e) => e.power.startsWith("DEFAULT_ADMIN_ROLE") && isKeyHolder(node(e.from)));
  const upgradeByKey = r.edges.some((e) => e.power.startsWith("upgrade") && isKeyHolder(node(e.from)));
  const ownerTargets = uniq(ownerEdges.filter((e) => e.power.startsWith("owner")).map((e) => e.to));

  const recipes: Recipe[] = [
    {
      key: "owner-controller",
      name: "Owner controller",
      summary: "A timelocked Latch controller becomes owner() (or the ProxyAdmin owner). Every change is queued in public and needs an ML-DSA signature.",
      applicable: ownerTargets.length > 0,
      reason: ownerTargets.length
        ? `${ownerTargets.length} contract${ownerTargets.length === 1 ? "" : "s"} in this graph ${ownerTargets.length === 1 ? "has" : "have"} an owner held by a classical key.`
        : "No owner() held by a classical key was found.",
      href: "/console/controllers",
    },
    {
      key: "role-controller",
      name: "Role controller",
      summary: "Grant DEFAULT_ADMIN_ROLE to a Latch controller, then the ECDSA holders renounce it.",
      applicable: roleEdges.length > 0,
      reason: roleEdges.length
        ? `${uniq(roleEdges.map((e) => e.from)).length} classical holder(s) of DEFAULT_ADMIN_ROLE.`
        : "No readable DEFAULT_ADMIN_ROLE holder with a classical key.",
      href: "/console/controllers",
    },
    {
      key: "treasury-account",
      name: "Post-quantum treasury account",
      summary: "Move the value to a Latch smart account. Only an ML-DSA-44 signature can move it; the relaying wallet only pays gas.",
      applicable: (isWallet || isSafe) && !clean,
      reason:
        isSafe && isPq(target)
          ? "The Safe already needs a post-quantum co-signature from its Latch guard."
          : isWallet || isSafe
            ? `The value sits behind ${isSafe ? "a Safe of ECDSA owners" : "one ECDSA key"}.`
            : "The target is not a wallet or Safe that holds value directly.",
      href: "/console/accounts",
    },
    {
      key: "hybrid-account",
      name: "Hybrid account",
      summary: "Like the treasury account, but every move needs both ML-DSA-44 and SLH-DSA-SHA2-128s signatures (two independent assumptions).",
      applicable: (isWallet || isSafe) && !clean,
      reason: highValue
        ? `Holds ${trimEth(valueWei)} ETH, above our ${HIGH_VALUE_ETH} ETH rule of thumb.`
        : `Worth it when one account holds very high value (our rule of thumb: ${HIGH_VALUE_ETH} ETH or more).`,
      href: "/console/accounts",
    },
  ];

  const recommended: RecipeKey | null = clean
    ? null
    : ownerTargets.length
      ? "owner-controller"
      : roleEdges.length
        ? "role-controller"
        : isWallet || isSafe
          ? highValue
            ? "hybrid-account"
            : "treasury-account"
          : null;

  const steps: PlanStep[] = [];
  steps.push({
    key: "inspect",
    title: "Inspect the contract",
    detail: `Read at block ${r.block}: ${r.summary}`,
    status: "done",
    commands: [`latchkit inspect ${r.target} --network ${net}`],
  });

  const usesController = recommended === "owner-controller" || recommended === "role-controller";
  const hybrid = recommended === "hybrid-account";
  const pqDeployed = controller ? isPq(node(controller)) || r.edges.some((e) => e.from === controller) : false;
  const handedOver = controller ? r.edges.some((e) => e.from === controller) : false;

  if (!recommended) {
    steps.push({
      key: "none",
      title: "Nothing to migrate",
      detail: clean
        ? r.nodes.some((n) => n.exposure === "pq")
          ? "Every authority path we could follow ends in a post-quantum key."
          : "We found no owner, admin, role or Safe that a key controls. Re-inspect after any upgrade."
        : "We found ECDSA keys, but none holds owner, admin or value we know how to move. Check the findings.",
      status: "n/a",
    });
  } else {
    steps.push({
      key: "key",
      title: hybrid ? "Make two post-quantum keys" : "Make a post-quantum key",
      detail: "Keys are made in your browser or with the CLI and never leave it. Back up the file and its password.",
      status: "ready",
      commands: hybrid
        ? ["latchkit keygen --scheme ml-dsa-44 --out treasury.latchkey.json", "latchkit keygen --scheme slh-dsa-sha2-128s --out treasury-slh.latchkey.json"]
        : [`latchkit keygen --scheme ml-dsa-44 --out ${usesController ? "admin" : "treasury"}.latchkey.json`],
      link: { href: "/console/keys", label: "Make a key in the browser" },
    });

    steps.push({
      key: "deploy",
      title: usesController ? "Deploy a Latch controller" : hybrid ? "Deploy a hybrid account" : "Deploy a Latch account",
      detail: controller
        ? `Recorded: ${controller}.`
        : ctx.live
          ? usesController
            ? "Pick the key and a delay (1 hour to 30 days). Every change to the contract will wait that long in public."
            : "The account address is predicted from the key (CREATE2), so you can check it before paying gas."
          : `The Latch factories are not deployed on ${net} yet, so this step waits for that deployment.`,
      status: controller ? "done" : ctx.live ? "ready" : "blocked",
      link: { href: usesController ? "/console/controllers" : "/console/accounts", label: usesController ? "Open controllers" : "Open accounts" },
    });

    steps.push({
      key: "verify",
      title: usesController ? "Check the controller before handing over" : "Check the account before moving value",
      detail: "The inspector must call it a Latch " + (usesController ? "controller" : "account") + " with a post-quantum key.",
      status: !controller ? "blocked" : pqDeployed ? "done" : "ready",
      commands: [`latchkit inspect ${controller ?? (usesController ? PLACEHOLDER : "<account>")} --network ${net}`],
    });

    const c = (controller ?? PLACEHOLDER) as Address;
    const txs: NonNullable<PlanStep["txs"]> = [];
    const commands: string[] = [];
    let detail = "";
    if (recommended === "owner-controller") {
      for (const to of ownerTargets) {
        const e = ownerEdges.find((x) => x.to === to)!;
        txs.push({ from: e.from, to, label: `transferOwnership(${controller ? short(c) : PLACEHOLDER})`, data: controller ? encodeFunctionData({ abi: ownableAbi, functionName: "transferOwnership", args: [c] }) : "0xf2fde38b" });
      }
      detail =
        "The current owner sends this one transaction. If the contract uses two-step ownership (pendingOwner), the controller then accepts it through a queued operation: make the digest below, sign it, and relay the queue call.";
      commands.push(
        `latchkit digest controller --chain ${r.chainId} --controller ${controller ?? PLACEHOLDER} --nonce <nonce> --action queue --target ${ownerTargets[0]} --value 0 --data 0x79ba5097 --salt <salt>`,
        "latchkit sign admin.latchkey.json <digest> --out sig.hex",
        `latchkit calldata queue --target ${ownerTargets[0]} --value 0 --data 0x79ba5097 --salt <salt> --sig sig.hex`,
      );
    } else if (recommended === "role-controller") {
      const contracts = uniq(roleEdges.map((e) => e.to));
      for (const to of contracts) {
        const holder = roleEdges.find((e) => e.to === to)!.from;
        txs.push({ from: holder, to, label: `grantRole(DEFAULT_ADMIN_ROLE, ${controller ? short(c) : PLACEHOLDER})`, data: controller ? encodeFunctionData({ abi: roleAbi, functionName: "grantRole", args: [DEFAULT_ADMIN_ROLE, c] }) : "0x2f2ff15d" });
      }
      for (const e of roleEdges) {
        txs.push({ from: e.from, to: e.to, label: `renounceRole(DEFAULT_ADMIN_ROLE, ${short(e.from)})`, data: encodeFunctionData({ abi: roleAbi, functionName: "renounceRole", args: [DEFAULT_ADMIN_ROLE, getAddress(e.from)] }) });
      }
      detail = "Grant first, check the controller holds the role (re-inspect), then each classical holder renounces. Other roles (minter, pauser) stay where they are until the controller re-grants them.";
    } else {
      detail = isSafe
        ? "Propose a transfer of the balance from the Safe to the account in the Safe app; the owners sign it as usual. Token balances move with transfer(account, amount)."
        : "Send the balance from the wallet to the account. Do it in as few transactions as possible: the first one publishes this key's public key if it is not public yet.";
      if (target) txs.push({ from: r.target, to: controller ?? "<account>", label: isSafe ? `Safe transaction: send ${trimEth(valueWei)} ETH` : `send ${trimEth(valueWei)} ETH, minus gas`, data: "0x" });
    }
    steps.push({
      key: "handover",
      title: recommended === "owner-controller" ? "Hand ownership to the controller" : recommended === "role-controller" ? "Move the admin role to the controller" : "Move the value to the account",
      detail,
      status: handedOver || ctx.status === "enforced" ? "done" : controller ? "ready" : "blocked",
      txs,
      commands: commands.length ? commands : undefined,
    });

    steps.push({
      key: "confirm",
      title: "Re-inspect and confirm",
      detail: "The workspace becomes enforced when a fresh inspection finds no ECDSA key left in control.",
      status: ctx.status === "enforced" ? "done" : handedOver || ctx.status === "migration-pending" ? "ready" : "blocked",
      commands: [`latchkit inspect ${r.target} --network ${net}`],
    });
  }

  const risks: string[] = [];
  const covered = new Set([...ownerEdges, ...roleEdges].map((e) => e.from));
  const others = r.edges.filter((e) => node(e.from)?.kind === "eoa" && !covered.has(e.from) && e.power !== "Safe owner");
  for (const e of dedupe(others)) risks.push(`${short(e.from)} keeps "${e.power}" with an ECDSA key; this recipe does not move it.`);
  if (upgradeByKey && recommended !== "owner-controller") risks.push("A classical key can still upgrade the code, which overrides every other control.");
  if (r.findings.some((f) => f.title.startsWith("Role holders are not enumerable")))
    risks.push("Role holders are not listed on-chain, so roles held by other keys may exist. Check RoleGranted events.");
  if (exposed.length) risks.push(`${exposed.length} key${exposed.length === 1 ? " has" : "s have"} a public key on-chain already; until the handover, a large enough quantum computer could forge their signatures.`);
  if (ecdsa.some((n) => n.exposure === "ecdsa-hidden"))
    risks.push("Keys that have never sent a transaction publish their public key with the handover transaction itself. Send it in one go.");
  if (r.meta?.implementation) risks.push("The logic contract can change at the next upgrade; re-inspect after every upgrade.");
  risks.push("Latch contracts are not audited. Rehearse the whole plan on testnet first.");

  return { recommended, recipes, steps, risks, ecdsaKeys: ecdsa.length, exposedKeys: exposed.length };
}

/** Status after a fresh inspection. */
export function statusAfterInspection(prev: WorkspaceStatus | null, r: InspectResult): WorkspaceStatus {
  const ecdsa = r.nodes.some((n) => n.kind === "eoa");
  const pq = r.nodes.some((n) => n.exposure === "pq");
  if (!ecdsa && pq) return "enforced";
  if (ecdsa && (prev === "enforced" || prev === "needs-recheck")) return "needs-recheck";
  return prev ?? "inspected";
}

function uniq<T>(a: T[]) {
  return [...new Set(a)];
}
function dedupe(edges: AuthorityEdge[]) {
  const seen = new Set<string>();
  return edges.filter((e) => (seen.has(e.from + e.power) ? false : (seen.add(e.from + e.power), true)));
}
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
/** ETH amount for people: up to 6 decimals, "under 0.000001" for dust. */
export function trimEth(wei: bigint) {
  if (wei > BigInt(0) && wei < BigInt(10) ** BigInt(12)) return "under 0.000001";
  const [i, f = ""] = formatEther(wei).split(".");
  const frac = f.slice(0, 6).replace(/0+$/, "");
  return frac ? `${i}.${frac}` : i;
}
