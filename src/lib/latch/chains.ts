import { defineChain } from "viem";

export const rhMainnet = defineChain({
  id: 4663,
  name: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [process.env.NEXT_PUBLIC_RH_MAINNET_RPC || "https://rpc.mainnet.chain.robinhood.com", "https://robinhood.drpc.org"] } },
  blockExplorers: { default: { name: "Blockscout", url: "https://robinhoodchain.blockscout.com" } },
});

export const rhTestnet = defineChain({
  id: 46630,
  name: "Robinhood Chain Testnet",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [process.env.NEXT_PUBLIC_RH_TESTNET_RPC || "https://rpc.testnet.chain.robinhood.com", "https://robinhood-testnet.drpc.org"] } },
  blockExplorers: { default: { name: "Explorer", url: "https://explorer.testnet.chain.robinhood.com" } },
  testnet: true,
});

export type NetworkName = "mainnet" | "testnet";

export const CHAINS = { mainnet: rhMainnet, testnet: rhTestnet } as const;

/** Every RPC to try, in order: env override, the official endpoint (wide getLogs ranges), then drpc. */
export function rpcUrls(network: NetworkName): string[] {
  const env = network === "mainnet" ? process.env.RH_MAINNET_RPC : process.env.RH_TESTNET_RPC;
  return [...new Set([env, ...CHAINS[network].rpcUrls.default.http].filter(Boolean) as string[])];
}

export function rpcUrl(network: NetworkName): string {
  const env = network === "mainnet" ? process.env.RH_MAINNET_RPC : process.env.RH_TESTNET_RPC;
  return env || CHAINS[network].rpcUrls.default.http[0];
}

export function explorer(network: NetworkName, kind: "address" | "tx", id: string) {
  return `${CHAINS[network].blockExplorers.default.url}/${kind}/${id}`;
}
