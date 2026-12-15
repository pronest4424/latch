"use client";
// Browser-only state: keyfiles (encrypted), tracked accounts/controllers, watchlist, network choice.
// Nothing here is ever sent to the server.
import { useSyncExternalStore } from "react";
import type { Keyfile } from "../latch/keyfile";
import type { NetworkName } from "../latch/chains";
import { isLive } from "../deployments";

export type TrackedKind = "account" | "hybrid" | "zk" | "controller";
export type Tracked = { address: string; kind: TrackedKind; network: NetworkName; label?: string; keyId?: string; addedAt: string };
export type StoredKey = Keyfile & { backedUpAt?: string };
export type Watch = { kind: "address" | "chain"; id: string; network?: NetworkName; note?: string; addedAt: string };

type State = {
  network: NetworkName;
  keys: StoredKey[];
  tracked: Tracked[];
  watch: Watch[];
  workspaceToken: string;
};

const KEY = "latch:v1";
/** First visit: testnet when Latch is deployed there, otherwise mainnet if that is live. A saved choice wins. */
export const DEFAULT_NETWORK: NetworkName = isLive("testnet") || !isLive("mainnet") ? "testnet" : "mainnet";

const EMPTY: State = { network: DEFAULT_NETWORK, keys: [], tracked: [], watch: [], workspaceToken: "" };

let state: State = EMPTY;
let loaded = false;
const listeners = new Set<() => void>();

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw) state = { ...EMPTY, ...JSON.parse(raw) };
  } catch {
    state = EMPTY;
  }
  if (!state.workspaceToken) {
    state = { ...state, workspaceToken: crypto.randomUUID() };
    persist();
  }
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY || !e.newValue) return;
    try {
      state = { ...EMPTY, ...JSON.parse(e.newValue) };
      listeners.forEach((l) => l());
    } catch {}
  });
}

function persist() {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(state));
  } catch {}
}

export function update(fn: (s: State) => State) {
  load();
  state = fn(state);
  persist();
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  load();
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useStore<T>(select: (s: State) => T): T {
  return useSyncExternalStore(
    subscribe,
    () => {
      load();
      return select(state);
    },
    () => select(EMPTY),
  );
}

export function getState() {
  load();
  return state;
}

export const actions = {
  setNetwork: (network: NetworkName) => update((s) => ({ ...s, network })),
  addKey: (k: StoredKey) => update((s) => ({ ...s, keys: [...s.keys.filter((x) => x.keyId !== k.keyId), k] })),
  removeKey: (keyId: string) => update((s) => ({ ...s, keys: s.keys.filter((k) => k.keyId !== keyId) })),
  markBackedUp: (keyId: string) =>
    update((s) => ({ ...s, keys: s.keys.map((k) => (k.keyId === keyId ? { ...k, backedUpAt: new Date().toISOString() } : k)) })),
  track: (t: Omit<Tracked, "addedAt">) =>
    update((s) => ({
      ...s,
      tracked: [
        ...s.tracked.filter((x) => !(x.address.toLowerCase() === t.address.toLowerCase() && x.network === t.network)),
        { ...t, addedAt: new Date().toISOString() },
      ],
    })),
  untrack: (address: string, network: NetworkName) =>
    update((s) => ({ ...s, tracked: s.tracked.filter((x) => !(x.address.toLowerCase() === address.toLowerCase() && x.network === network)) })),
  toggleWatch: (w: Omit<Watch, "addedAt">) =>
    update((s) => {
      const has = s.watch.some((x) => x.kind === w.kind && x.id.toLowerCase() === w.id.toLowerCase());
      return {
        ...s,
        watch: has ? s.watch.filter((x) => !(x.kind === w.kind && x.id.toLowerCase() === w.id.toLowerCase())) : [...s.watch, { ...w, addedAt: new Date().toISOString() }],
      };
    }),
};
