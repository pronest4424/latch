// Migration plan: the exact calls that hand a contract's admin powers to a new owner, normally a Latch controller.
// It reads the chain (EIP-1967 proxy admin, Ownable / Ownable2Step, AccessControl and its DefaultAdminRules variant),
// names who must send each call, and encodes the calldata. It never signs or sends anything.
//
// simulatePlan() runs each call with eth_call from the address that must send it, against today's state, one call at
// a time. That is advisory: it does not chain the steps, and follow-up steps (which only work after an earlier one)
// are not simulated.
import { encodeFunctionData, getAddress, keccak256, stringToBytes, zeroAddress, type Address, type Hex, type PublicClient } from "viem";
import { CHAINS, type NetworkName } from "../latch/chains";
import { clientFor, isOfficialLatchProxy } from "./inspect";

const SLOT_IMPL = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
const SLOT_ADMIN = "0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103";
const DEFAULT_ADMIN_ROLE = ("0x" + "00".repeat(32)) as Hex;
const KIND_ACCOUNT = keccak256(stringToBytes("latch.account.v1"));
const KIND_HYBRID = keccak256(stringToBytes("latch.hybrid.v1"));
const KIND_ZK = keccak256(stringToBytes("latch.zkaccount.v1"));
const KIND_CONTROLLER = keccak256(stringToBytes("latch.controller.v1"));

const fn = (name: string, inputs: string[], outputs: string[] = [], stateMutability: "view" | "nonpayable" = "nonpayable") =>
  ({ type: "function", name, stateMutability, inputs: inputs.map((type) => ({ type })), outputs: outputs.map((type) => ({ type })) }) as const;
const ABI = {
  owner: [fn("owner", [], ["address"], "view")],
  pendingOwner: [fn("pendingOwner", [], ["address"], "view")],
  defaultAdmin: [fn("defaultAdmin", [], ["address"], "view")],
  latchKind: [fn("latchKind", [], ["bytes32"], "view")],
  getOwners: [fn("getOwners", [], ["address[]"], "view")],
  supportsInterface: [fn("supportsInterface", ["bytes4"], ["bool"], "view")],
  hasRole: [fn("hasRole", ["bytes32", "address"], ["bool"], "view")],
  getRoleMemberCount: [fn("getRoleMemberCount", ["bytes32"], ["uint256"], "view")],
  getRoleMember: [fn("getRoleMember", ["bytes32", "uint256"], ["address"], "view")],
  transferOwnership: [fn("transferOwnership", ["address"])],
  acceptOwnership: [fn("acceptOwnership", [])],
  changeAdmin: [fn("changeAdmin", ["address"])],
  grantRole: [fn("grantRole", ["bytes32", "address"])],
  renounceRole: [fn("renounceRole", ["bytes32", "address"])],
  beginDefaultAdminTransfer: [fn("beginDefaultAdminTransfer", ["address"])],
  acceptDefaultAdminTransfer: [fn("acceptDefaultAdminTransfer", [])],
};

export type HolderKind = "eoa" | "safe" | "latch-controller" | "latch-account" | "latch-hybrid" | "contract";
export type MigrationSurface = "proxy-admin" | "ownable" | "access-control";

export type MigrationStep = {
  key: string;
  surface: MigrationSurface;
  title: string;
  detail: string;
  /** Who must send the call. Null when it could not be read (for example role holders that are not enumerable). */
  from: Address | null;
  fromKind: HolderKind | null;
  to: Address;
  data: Hex;
  /** Only works after an earlier step has run (accept a transfer, renounce after a grant). */
  followUp: boolean;
  /** latchkit commands when the sender is a Latch controller, which queues the call behind its delay. */
  commands?: string[];
};

export type MigrationPlan = {
  network: NetworkName;
  chainId: number;
  target: Address;
  newOwner: Address;
  newOwnerKind: HolderKind;
  block: string;
  checkedAt: string;
  steps: MigrationStep[];
  warnings: string[];
  summary: string;
};

export type StepSimulation = { key: string; ok: boolean | null; note: string };

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

async function tryRead<T>(c: PublicClient, address: Address, abi: readonly unknown[], functionName: string, args: unknown[] = []): Promise<T | null> {
  try {
    return (await c.readContract({ address, abi: abi as never, functionName, args } as never)) as T;
  } catch {
    return null;
  }
}

async function kindOf(c: PublicClient, network: NetworkName, address: Address): Promise<HolderKind> {
  const code = await c.getCode({ address }).catch(() => undefined);
  if (!code || code === "0x" || code.startsWith("0xef0100")) return "eoa";
  const kind = await tryRead<Hex>(c, address, ABI.latchKind, "latchKind");
  // Any contract can answer latchKind(); only a proxy of an official Latch implementation counts (as in the inspector).
  if (isOfficialLatchProxy(network, code, kind)) {
    if (kind === KIND_CONTROLLER) return "latch-controller";
    if (kind === KIND_ACCOUNT || kind === KIND_ZK) return "latch-account";
    if (kind === KIND_HYBRID) return "latch-hybrid";
  }
  const owners = await tryRead<Address[]>(c, address, ABI.getOwners, "getOwners");
  return owners ? "safe" : "contract";
}

const SENDER_NOTE: Record<HolderKind, string> = {
  eoa: "Sent by that wallet key.",
  safe: "That is a Safe: propose the call in the Safe app and collect the owners' signatures.",
  "latch-controller": "That is a Latch controller: queue the call with a post-quantum signature and execute it after the delay.",
  "latch-account": "That is a Latch account: send it as a signed account call.",
  "latch-hybrid": "That is a Latch hybrid account: send it as a signed account call (both signatures).",
  contract: "That is a contract we do not recognise; send the call however it acts on other contracts.",
};

function queueCommands(chainId: number, controller: Address, to: Address, data: Hex): string[] {
  return [
    `latchkit digest controller --chain ${chainId} --controller ${controller} --nonce <nonce> --action queue --target ${to} --value 0 --data ${data} --salt <salt>`,
    "latchkit sign admin.latchkey.json <digest> --out sig.hex",
    `latchkit calldata queue --target ${to} --value 0 --data ${data} --salt <salt> --sig sig.hex`,
  ];
}

/** Build the plan for handing `target`'s admin powers to `newOwner` on `network`. */
export async function buildMigrationPlan(network: NetworkName, targetRaw: string, newOwnerRaw: string, c: PublicClient = clientFor(network)): Promise<MigrationPlan> {
  const target = getAddress(targetRaw);
  const newOwner = getAddress(newOwnerRaw);
  const chainId = CHAINS[network].id;
  const steps: MigrationStep[] = [];
  const warnings: string[] = [];
  const block = await c.getBlockNumber();
  const [targetKind, newOwnerKind] = await Promise.all([kindOf(c, network, target), kindOf(c, network, newOwner)]);

  const base = { network, chainId, target, newOwner, newOwnerKind, block: block.toString(), checkedAt: new Date().toISOString() };
  if (targetKind === "eoa") {
    return { ...base, steps, warnings, summary: "This address is a wallet, not a contract: it has no owner to hand over. To protect what it holds, move it to a Latch account (see How to fix)." };
  }
  if (targetKind.startsWith("latch-")) {
    return { ...base, steps, warnings, summary: "This is a Latch contract already: only a post-quantum signature changes it. Nothing to migrate." };
  }
  if (newOwnerKind === "eoa") {
    warnings.push(
      `The new owner ${short(newOwner)} has no contract code on ${network}: it is a plain wallet key (ECDSA) or a typo. Handing power to it does not remove an ECDSA key. Use the address of your Latch controller.`,
    );
  } else if (newOwnerKind === "latch-account" || newOwnerKind === "latch-hybrid") {
    warnings.push("The new owner is a Latch account. It needs a post-quantum signature, but changes then run at once; a Latch controller also makes every change wait in public.");
  } else if (newOwnerKind !== "latch-controller") {
    warnings.push(`The new owner ${short(newOwner)} is not a Latch controller (${newOwnerKind === "safe" ? "it is a Safe of ECDSA owners" : "it is not a proxy of an official Latch controller on this network"}). Check the address.`);
  }

  const kinds = new Map<Address, HolderKind>([
    [target, targetKind],
    [newOwner, newOwnerKind],
  ]);
  const kindCached = async (a: Address) => {
    const k = kinds.get(a) ?? (await kindOf(c, network, a));
    kinds.set(a, k);
    return k;
  };
  const step = async (s: Omit<MigrationStep, "fromKind" | "commands">): Promise<void> => {
    const fromKind = s.from ? await kindCached(s.from) : null;
    const commands = s.from && fromKind === "latch-controller" ? queueCommands(chainId, s.from, s.to, s.data) : undefined;
    steps.push({ ...s, detail: fromKind ? `${s.detail} ${SENDER_NOTE[fromKind]}` : s.detail, fromKind, ...(commands ? { commands } : {}) });
  };

  // 1. EIP-1967 proxy admin
  const slot = async (s: Hex) => {
    const v = await c.getStorageAt({ address: target, slot: s }).catch(() => undefined);
    return v && BigInt(v) !== BigInt(0) ? getAddress(("0x" + v.slice(-40)) as Hex) : null;
  };
  const [impl, admin] = await Promise.all([slot(SLOT_IMPL), slot(SLOT_ADMIN)]);
  if (admin && admin !== newOwner) {
    const adminKind = await kindCached(admin);
    if (adminKind === "eoa") {
      await step({
        key: "proxy-admin",
        surface: "proxy-admin",
        title: `changeAdmin(${short(newOwner)}) on the proxy`,
        detail: `The proxy's admin slot holds the wallet ${short(admin)}, which can replace all of the code. This moves that power.`,
        from: admin,
        to: target,
        data: encodeFunctionData({ abi: ABI.changeAdmin, functionName: "changeAdmin", args: [newOwner] }),
        followUp: false,
      });
      warnings.push("changeAdmin exists on OpenZeppelin 4.x transparent proxies. Newer proxies have a fixed ProxyAdmin contract instead; if the simulation reverts, check which one this is.");
    } else {
      const paOwner = await tryRead<Address>(c, admin, ABI.owner, "owner");
      if (paOwner && getAddress(paOwner) === newOwner) {
        // already moved
      } else if (paOwner && getAddress(paOwner) !== zeroAddress) {
        await step({
          key: "proxy-admin",
          surface: "proxy-admin",
          title: `transferOwnership(${short(newOwner)}) on the ProxyAdmin`,
          detail: `The ProxyAdmin ${short(admin)} can replace all of the code, and its owner is ${short(getAddress(paOwner))}.`,
          from: getAddress(paOwner),
          to: admin,
          data: encodeFunctionData({ abi: ABI.transferOwnership, functionName: "transferOwnership", args: [newOwner] }),
          followUp: false,
        });
        warnings.push(`A ProxyAdmin can administer several proxies. Its new owner gets upgrade power over every proxy that ${short(admin)} administers, not only this one.`);
      } else if (!paOwner) {
        warnings.push(`The proxy admin ${short(admin)} is a contract without owner(). Move its power by hand; no call is generated for it.`);
      }
    }
  }

  // 2. Ownable / Ownable2Step
  const owner = await tryRead<Address>(c, target, ABI.owner, "owner");
  const pending = await tryRead<Address>(c, target, ABI.pendingOwner, "pendingOwner");
  const twoStep = pending !== null;
  if (owner) {
    const o = getAddress(owner);
    if (o === zeroAddress) {
      warnings.push("owner() is address zero: ownership was renounced, so there is no owner to hand over.");
    } else if (o !== newOwner) {
      if (!(twoStep && getAddress(pending!) === newOwner)) {
        await step({
          key: "ownable",
          surface: "ownable",
          title: `transferOwnership(${short(newOwner)})`,
          detail: `owner() is ${short(o)}.${impl && !admin ? " With no admin slot this is probably a UUPS proxy, where the owner also authorises upgrades." : ""}${twoStep ? " The contract uses two-step ownership, so this only nominates the new owner." : ""}`,
          from: o,
          to: target,
          data: encodeFunctionData({ abi: ABI.transferOwnership, functionName: "transferOwnership", args: [newOwner] }),
          followUp: false,
        });
      }
      if (twoStep) {
        await step({
          key: "ownable-accept",
          surface: "ownable",
          title: "acceptOwnership() from the new owner",
          detail: "Two-step ownership: the transfer completes only when the new owner calls acceptOwnership().",
          from: newOwner,
          to: target,
          data: encodeFunctionData({ abi: ABI.acceptOwnership, functionName: "acceptOwnership" }),
          followUp: true,
        });
      }
    }
  }

  // 3. AccessControl (DEFAULT_ADMIN_ROLE), including OpenZeppelin's AccessControlDefaultAdminRules
  const isAC =
    (await tryRead<boolean>(c, target, ABI.supportsInterface, "supportsInterface", ["0x7965db0b"])) === true ||
    (await tryRead<boolean>(c, target, ABI.hasRole, "hasRole", [DEFAULT_ADMIN_ROLE, newOwner])) !== null;
  if (isAC) {
    const already = (await tryRead<boolean>(c, target, ABI.hasRole, "hasRole", [DEFAULT_ADMIN_ROLE, newOwner])) === true;
    const defaultAdmin = await tryRead<Address>(c, target, ABI.defaultAdmin, "defaultAdmin");
    if (defaultAdmin !== null) {
      const da = getAddress(defaultAdmin);
      if (da !== newOwner && da !== zeroAddress) {
        await step({
          key: "default-admin-begin",
          surface: "access-control",
          title: `beginDefaultAdminTransfer(${short(newOwner)})`,
          detail: `The contract uses AccessControlDefaultAdminRules: the one default admin, ${short(da)}, starts the transfer and the contract makes it wait its own delay.`,
          from: da,
          to: target,
          data: encodeFunctionData({ abi: ABI.beginDefaultAdminTransfer, functionName: "beginDefaultAdminTransfer", args: [newOwner] }),
          followUp: false,
        });
        await step({
          key: "default-admin-accept",
          surface: "access-control",
          title: "acceptDefaultAdminTransfer() from the new owner",
          detail: "After the contract's delay has passed, the new owner accepts and the old admin loses the role.",
          from: newOwner,
          to: target,
          data: encodeFunctionData({ abi: ABI.acceptDefaultAdminTransfer, functionName: "acceptDefaultAdminTransfer" }),
          followUp: true,
        });
      }
    } else {
      const count = await tryRead<bigint>(c, target, ABI.getRoleMemberCount, "getRoleMemberCount", [DEFAULT_ADMIN_ROLE]);
      const holders: Address[] = [];
      if (count !== null) {
        const n = Number(count > BigInt(10) ? BigInt(10) : count);
        for (let i = 0; i < n; i++) {
          const m = await tryRead<Address>(c, target, ABI.getRoleMember, "getRoleMember", [DEFAULT_ADMIN_ROLE, BigInt(i)]);
          if (m && getAddress(m) !== newOwner) holders.push(getAddress(m));
        }
      } else {
        warnings.push("The contract does not list its role holders, so the plan cannot name who holds DEFAULT_ADMIN_ROLE. Find them from RoleGranted events in the explorer.");
      }
      if (!already) {
        await step({
          key: "role-grant",
          surface: "access-control",
          title: `grantRole(DEFAULT_ADMIN_ROLE, ${short(newOwner)})`,
          detail: holders.length ? `Sent by a current holder of DEFAULT_ADMIN_ROLE, ${short(holders[0])}.` : "Sent by any current holder of DEFAULT_ADMIN_ROLE.",
          from: holders[0] ?? null,
          to: target,
          data: encodeFunctionData({ abi: ABI.grantRole, functionName: "grantRole", args: [DEFAULT_ADMIN_ROLE, newOwner] }),
          followUp: false,
        });
      }
      for (const h of holders) {
        await step({
          key: `role-renounce-${h}`,
          surface: "access-control",
          title: `renounceRole(DEFAULT_ADMIN_ROLE, ${short(h)})`,
          detail: "Only after a re-inspection shows the new owner holds the role. Until every old holder renounces, their keys keep full admin power.",
          from: h,
          to: target,
          data: encodeFunctionData({ abi: ABI.renounceRole, functionName: "renounceRole", args: [DEFAULT_ADMIN_ROLE, h] }),
          followUp: true,
        });
      }
      warnings.push("Other roles (minter, pauser, upgrader and so on) stay where they are. The new owner can re-grant them once it holds DEFAULT_ADMIN_ROLE.");
    }
  }

  if (targetKind === "safe") warnings.push("The target is a Safe. Its owners are not moved by this plan: change them in the Safe app, or protect the Safe with a Latch guard.");

  const handovers = steps.filter((s) => !s.followUp).length;
  const followUps = steps.length - handovers;
  const summary =
    steps.length === 0
      ? owner || admin || isAC
        ? `Nothing to hand over: every admin power we can read is already with ${short(newOwner)}, renounced, or not movable by a generated call.`
        : "No owner, proxy admin or AccessControl admin found. The power may sit somewhere the plan does not read; check the authority graph."
      : `${handovers} handover call${handovers === 1 ? "" : "s"}${followUps ? ` and ${followUps} follow-up${followUps === 1 ? "" : "s"}` : ""} move the admin powers we can read to ${short(newOwner)}.`;
  return { ...base, steps, warnings, summary };
}

/** eth_call each step from its sender, against the current state. Advisory only. */
export async function simulatePlan(network: NetworkName, plan: MigrationPlan, c: PublicClient = clientFor(network)): Promise<StepSimulation[]> {
  const out: StepSimulation[] = [];
  for (const s of plan.steps) {
    if (s.followUp) {
      out.push({ key: s.key, ok: null, note: "Not simulated: it only works after an earlier step has run." });
      continue;
    }
    if (!s.from) {
      out.push({ key: s.key, ok: null, note: "Not simulated: the sender could not be read." });
      continue;
    }
    try {
      await c.call({ account: s.from, to: s.to, data: s.data });
      out.push({ key: s.key, ok: true, note: `eth_call from ${short(s.from)} succeeds at the current block.` });
    } catch (e) {
      const err = e as Error & { shortMessage?: string };
      out.push({ key: s.key, ok: false, note: `eth_call from ${short(s.from)} reverts: ${(err.shortMessage ?? err.message).split("\n")[0].slice(0, 200)}` });
    }
  }
  return out;
}
