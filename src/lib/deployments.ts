import data from "@/contracts/deployments.json";
import type { Address } from "viem";
import type { NetworkName } from "./latch/chains";

export type Deployment = {
  chainId: number;
  deployedAt: string | null;
  contracts: Partial<
    Record<
      | "MLDSA44Verifier"
      | "SLHDSASha2128sVerifier"
      | "LatchAccountFactory"
      | "LatchHybridFactory"
      | "LatchControllerFactory",
      { address: Address; tx?: string; block?: number; gasUsed?: number; feeWei?: string }
    >
  >;
  deployer?: Address;
  implementations?: Record<string, Address>;
  demo?: Record<string, Address | string | number>;
  /** Source verification on Sourcify, keyed by lowercase address. */
  verified?: Record<string, { match: string; verifiedAt: string }>;
  /** Written by scripts/e2e-chain.ts on a live chain. */
  e2e?: E2ERun;
};

export type E2ERun = {
  chainId: number;
  ranAt: string;
  relayer: Address;
  demo: { account: Address; hybrid: Address; controller: Address; queuedOp: string; eta: number; executedAt?: number };
  transactions: { label: string; hash: string; block: number; gasUsed: number; feeWei: string }[];
  checks: { label: string; result: string }[];
  totals: { gas: number; feeWei: string };
};

// NEXT_PUBLIC_LOCAL_DEPLOYMENTS (JSON of one Deployment) replaces the testnet entry: used only for local test chains.
const local = process.env.NEXT_PUBLIC_LOCAL_DEPLOYMENTS;

export function deployments(): Record<NetworkName, Deployment> {
  const d = data as Record<NetworkName, Deployment>;
  return local ? { ...d, testnet: JSON.parse(local) as Deployment } : d;
}

export function isLive(network: NetworkName) {
  return Object.keys(deployments()[network]?.contracts ?? {}).length > 0;
}
