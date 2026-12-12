"use client";
// The relaying wallet: any EIP-1193 wallet found through EIP-6963. It only pays gas and submits the
// post-quantum-signed call; it has no authority over Latch accounts or controllers.
import { useSyncExternalStore } from "react";
import {
  createPublicClient,
  createWalletClient,
  custom,
  fallback,
  http,
  numberToHex,
  type Address,
  type EIP1193Provider,
  type Hex,
} from "viem";
import { CHAINS, rpcUrls, type NetworkName } from "../latch/chains";

type Info = { uuid: string; name: string; icon: string; rdns: string };
type Detail = { info: Info; provider: EIP1193Provider };

type WalletState = { providers: Detail[]; active: Detail | null; account: Address | null; chainId: number | null };

let ws: WalletState = { providers: [], active: null, account: null, chainId: null };
const subs = new Set<() => void>();
let started = false;

function emit(next: Partial<WalletState>) {
  ws = { ...ws, ...next };
  subs.forEach((s) => s());
}

function start() {
  if (started || typeof window === "undefined") return;
  started = true;
  window.addEventListener("eip6963:announceProvider", (e: Event) => {
    const d = (e as CustomEvent<Detail>).detail;
    if (!ws.providers.some((p) => p.info.uuid === d.info.uuid)) emit({ providers: [...ws.providers, d] });
  });
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  // Legacy injected wallet with no EIP-6963 support.
  setTimeout(() => {
    const eth = (window as unknown as { ethereum?: EIP1193Provider }).ethereum;
    if (!ws.providers.length && eth)
      emit({ providers: [{ info: { uuid: "injected", name: "Browser wallet", icon: "", rdns: "injected" }, provider: eth }] });
  }, 400);
}

export function useWallet() {
  return useSyncExternalStore(
    (s) => {
      start();
      subs.add(s);
      return () => subs.delete(s);
    },
    () => ws,
    () => ws,
  );
}

export async function connect(d: Detail) {
  const accounts = (await d.provider.request({ method: "eth_requestAccounts" })) as Address[];
  const chainId = Number(await d.provider.request({ method: "eth_chainId" }));
  emit({ active: d, account: accounts[0] ?? null, chainId });
  d.provider.on?.("accountsChanged", (a: Address[]) => emit({ account: a[0] ?? null }));
  d.provider.on?.("chainChanged", (c: string) => emit({ chainId: Number(c) }));
}

export function disconnect() {
  emit({ active: null, account: null, chainId: null });
}

export async function ensureChain(network: NetworkName) {
  const d = ws.active;
  if (!d) throw new Error("Connect a wallet first. It only pays gas.");
  const chain = CHAINS[network];
  if (ws.chainId === chain.id) return;
  try {
    await d.provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: numberToHex(chain.id) }] });
  } catch {
    await d.provider.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId: numberToHex(chain.id),
          chainName: chain.name,
          nativeCurrency: chain.nativeCurrency,
          rpcUrls: chain.rpcUrls.default.http,
          blockExplorerUrls: [chain.blockExplorers.default.url],
        },
      ],
    });
  }
  emit({ chainId: chain.id });
}

export function publicClient(network: NetworkName) {
  return createPublicClient({ chain: CHAINS[network], transport: fallback(rpcUrls(network).map((u) => http(u, { timeout: 15_000, retryCount: 1 }))) });
}

/**
 * Dry-runs the call first (eth_call from the relayer), so a bad signature or a limit breach is shown here
 * instead of as a failed transaction in the wallet. Then asks the wallet to send it.
 */
export async function relay(network: NetworkName, tx: { to: Address; data: Hex; value?: bigint }) {
  await ensureChain(network);
  const d = ws.active!;
  const account = ws.account!;
  const pc = publicClient(network);
  await pc.call({ account, to: tx.to, data: tx.data, value: tx.value }).catch((e: Error & { shortMessage?: string }) => {
    throw new Error(`Simulation failed, nothing was sent: ${e.shortMessage ?? e.message}`);
  });
  const gas = await pc.estimateGas({ account, to: tx.to, data: tx.data, value: tx.value });
  const wc = createWalletClient({ account, chain: CHAINS[network], transport: custom(d.provider) });
  const hash = await wc.sendTransaction({ to: tx.to, data: tx.data, value: tx.value, gas: (gas * BigInt(12)) / BigInt(10) });
  const receipt = await pc.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`Transaction ${hash} reverted.`);
  return { hash, receipt };
}

/** Like relay(), for a contract creation (no `to`): dry-run, estimate, send from the wallet, wait. Returns the new address. */
export async function deploy(network: NetworkName, data: Hex) {
  await ensureChain(network);
  const d = ws.active!;
  const account = ws.account!;
  const pc = publicClient(network);
  await pc.call({ account, data }).catch((e: Error & { shortMessage?: string }) => {
    throw new Error(`Simulation failed, nothing was sent: ${e.shortMessage ?? e.message}`);
  });
  const gas = await pc.estimateGas({ account, data });
  const wc = createWalletClient({ account, chain: CHAINS[network], transport: custom(d.provider) });
  const hash = await wc.sendTransaction({ data, gas: (gas * BigInt(12)) / BigInt(10) });
  const receipt = await pc.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success" || !receipt.contractAddress) throw new Error(`Deployment ${hash} failed.`);
  return { hash, address: receipt.contractAddress };
}
