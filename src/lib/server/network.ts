import "server-only";
import { createPublicClient, http, formatGwei } from "viem";
import { CHAINS, rpcUrl, type NetworkName } from "../latch/chains";

export type NetworkStatus = {
  id: NetworkName;
  name: string;
  chainId: number;
  reportedChainId: number | null;
  rpcUrl: string;
  explorerUrl: string;
  reachable: boolean;
  blockNumber: string | null;
  gasPriceGwei: string | null;
  latencyMs: number | null;
  error: string | null;
  checkedAt: string;
};

let cache: { at: number; value: NetworkStatus[] } | null = null;

export async function probeNetwork(id: NetworkName): Promise<NetworkStatus> {
  const chain = CHAINS[id];
  const url = rpcUrl(id);
  const client = createPublicClient({ chain, transport: http(url, { timeout: 8000, retryCount: 0 }) });
  const t0 = Date.now();
  try {
    const [block, cid, gas] = await Promise.all([client.getBlockNumber(), client.getChainId(), client.getGasPrice()]);
    return {
      id, name: chain.name, chainId: chain.id, reportedChainId: cid, rpcUrl: url, explorerUrl: chain.blockExplorers.default.url,
      reachable: cid === chain.id, blockNumber: block.toString(), gasPriceGwei: formatGwei(gas), latencyMs: Date.now() - t0,
      error: cid === chain.id ? null : `RPC reports chain ${cid}`, checkedAt: new Date().toISOString(),
    };
  } catch (e) {
    return {
      id, name: chain.name, chainId: chain.id, reportedChainId: null, rpcUrl: url, explorerUrl: chain.blockExplorers.default.url,
      reachable: false, blockNumber: null, gasPriceGwei: null, latencyMs: Date.now() - t0,
      error: (e as Error).message.split("\n")[0], checkedAt: new Date().toISOString(),
    };
  }
}

/** Both Robinhood networks, cached for 10 s. */
export async function networkStatus(): Promise<NetworkStatus[]> {
  if (cache && Date.now() - cache.at < 10_000) return cache.value;
  const value = await Promise.all([probeNetwork("mainnet"), probeNetwork("testnet")]);
  cache = { at: Date.now(), value };
  return value;
}
