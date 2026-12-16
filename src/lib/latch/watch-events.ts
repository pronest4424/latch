// Events the watchtower decodes, taken from the Latch contracts' ABIs (src/contracts/abis.ts, synced from
// contracts/out by scripts/sync-abis.mjs). Pure (no server imports), so the console shows the same list in its filter.
// Two contracts may emit an event with the same name and different arguments (`Executed` on accounts and on
// controllers): each entry is one topic0, and the event filter matches by name, so "Executed" covers both.
import { parseAbiItem, toEventSelector, type Abi, type AbiEvent, type Hex } from "viem";
import { latchAccountAbi, latchControllerAbi, latchControllerV2Abi, latchHybridAccountAbi, latchSafeGuardAbi, latchZKAccountAbi } from "@/contracts/abis";

export type WatchEvent = { name: string; signature: string; topic0: Hex; abi: AbiEvent; emitters: string[]; about: string };

const CONTROLLER = ["LatchController", "LatchControllerV2"];
const ACCOUNT = ["LatchAccount", "LatchHybridAccount", "LatchZKAccount"];
const ANY = ["any contract"];
const std = (sig: string) => parseAbiItem(sig) as AbiEvent;

/** The event item from a synced ABI. Throws at load if the ABI no longer has it, so a renamed event fails the build. */
function event(abi: Abi, name: string): AbiEvent {
  const item = abi.find((x): x is AbiEvent => x.type === "event" && x.name === name);
  if (!item) throw new Error(`watch-events: the ABI has no event ${name}`);
  return item;
}

const entry = (abi: AbiEvent, emitters: string[], about: string): WatchEvent => ({
  name: abi.name,
  signature: `${abi.name}(${abi.inputs.map((i) => i.type).join(",")})`,
  topic0: toEventSelector(abi),
  abi,
  emitters,
  about,
});

export const WATCH_EVENTS: readonly WatchEvent[] = [
  // Controllers (v1 and v2)
  entry(event(latchControllerAbi, "Queued"), CONTROLLER, "A change was queued. It can run once the delay has passed."),
  entry(event(latchControllerAbi, "Executed"), CONTROLLER, "A queued change ran."),
  entry(event(latchControllerAbi, "Cancelled"), CONTROLLER, "A queued change was cancelled."),
  entry(event(latchControllerAbi, "DelayChanged"), CONTROLLER, "The controller's delay changed."),
  // LatchControllerV2 only
  entry(event(latchControllerV2Abi, "ColdKeySet"), ["LatchControllerV2"], "The break-glass cold key was set, rotated or cleared."),
  entry(event(latchControllerV2Abi, "BreakGlassPauseExecuted"), ["LatchControllerV2"], "The cold key called pause() on a target without waiting for the delay."),
  // Accounts (ML-DSA and hybrid)
  entry(event(latchAccountAbi, "Executed"), ACCOUNT, "The account ran a signed batch of calls."),
  entry(event(latchAccountAbi, "DailyLimitScheduled"), ACCOUNT, "A higher daily limit was scheduled."),
  entry(event(latchAccountAbi, "DailyLimitChanged"), ACCOUNT, "The daily limit changed."),
  entry(event(latchAccountAbi, "DailyLimitCancelled"), ACCOUNT, "A scheduled daily limit was cancelled."),
  entry(event(latchAccountAbi, "GuardianChanged"), ACCOUNT, "The recovery guardian or its delay changed."),
  entry(event(latchAccountAbi, "RecoveryInitiated"), ACCOUNT, "The guardian started a key recovery."),
  entry(event(latchAccountAbi, "RecoveryExecuted"), ACCOUNT, "A key recovery completed: the account has a new key."),
  entry(event(latchAccountAbi, "RecoveryCancelled"), ACCOUNT, "A pending key recovery was cancelled."),
  entry(event(latchZKAccountAbi, "ProofsEnabledChanged"), ["LatchZKAccount"], "ZK proofs were switched on or off (by the owner, or off by the guardian)."),
  entry(event(latchHybridAccountAbi, "SlhKeyRotated"), ["LatchHybridAccount"], "The hybrid account's SLH-DSA key was replaced."),
  // Accounts, controllers and the Safe guard share the ML-DSA key base
  entry(event(latchAccountAbi, "KeyRotated"), [...ACCOUNT, ...CONTROLLER, "LatchSafeGuard"], "The ML-DSA-44 key was replaced."),
  // Safe guard
  entry(event(latchSafeGuardAbi, "GuardConsumed"), ["LatchSafeGuard"], "The guard accepted an ML-DSA-44 co-signature for a Safe transaction."),
  // Any contract: the standard OpenZeppelin / ERC-1967 admin events (owner change, upgrade, roles, pause). A contract
  // that declares one of these with other indexed arguments is skipped (it does not decode), never misread.
  entry(std("event OwnershipTransferred(address indexed previousOwner, address indexed newOwner)"), ANY, "The owner changed."),
  entry(std("event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner)"), ANY, "An ownership transfer was started (two-step)."),
  entry(std("event Upgraded(address indexed implementation)"), ANY, "The proxy's code was replaced (ERC-1967 upgrade)."),
  entry(std("event AdminChanged(address previousAdmin, address newAdmin)"), ANY, "The proxy admin changed (ERC-1967)."),
  entry(std("event BeaconUpgraded(address indexed beacon)"), ANY, "The proxy's beacon changed (ERC-1967)."),
  entry(std("event RoleGranted(bytes32 indexed role, address indexed account, address indexed sender)"), ANY, "A role was granted (AccessControl)."),
  entry(std("event RoleRevoked(bytes32 indexed role, address indexed account, address indexed sender)"), ANY, "A role was revoked (AccessControl)."),
  entry(std("event Paused(address account)"), ANY, "The contract was paused."),
  entry(std("event Unpaused(address account)"), ANY, "The contract was unpaused."),
];

/** Event names a subscription can filter on (an empty filter means all of them). */
export const WATCH_EVENT_NAMES: readonly string[] = [...new Set(WATCH_EVENTS.map((e) => e.name))];

export function watchEventByTopic(topic0: string | undefined): WatchEvent | null {
  if (!topic0) return null;
  const t = topic0.toLowerCase();
  return WATCH_EVENTS.find((e) => e.topic0 === t) ?? null;
}
