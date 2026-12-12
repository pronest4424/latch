import "server-only";
// Read-only preview of the credits holder price: does a wallet hold at least BRAND.token.minHolding LATCH on Robinhood
// Chain mainnet? It is the same rule makeQuote() applies, and a quote reads the balance again, so this only tells a
// wallet in advance which price its quote will carry. No staking, no custody, nothing is moved.
import { createPublicClient, getAddress, http, parseAbi, type Address } from "viem";
import { BRAND } from "@/lib/brand";
import { CHAINS, rpcUrl } from "@/lib/latch/chains";
import { DISCOUNTED_TOKENS_PER_CREDIT, TOKENS_PER_CREDIT, creditsConfig } from "./credits";

const erc20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function decimals() view returns (uint8)"]);
const TTL_MS = 60_000;

export type TokenTier = {
  wallet: Address;
  token: Address;
  symbol: string;
  decimals: number;
  /** Base units, as a string. */
  balance: string;
  /** Base units the holder price needs, as a string. */
  minHolding: string;
  qualifies: boolean;
  discountPercent: number;
  /** Whole tokens per credit this wallet's quote would use. */
  tokensPerCredit: string;
  /** The holder price only matters once paid credits are on. */
  creditsEnabled: boolean;
  checkedAt: string;
};

const cache = new Map<string, { at: number; value: TokenTier }>();

export async function tokenTier(walletRaw: string): Promise<TokenTier> {
  const cfg = creditsConfig();
  if (!cfg.token) throw new Error("No valid token address is configured.");
  const wallet = getAddress(walletRaw);
  const hit = cache.get(wallet);
  if (hit && Date.now() - hit.at < TTL_MS) return { ...hit.value, creditsEnabled: cfg.enabled };
  const c = createPublicClient({ chain: CHAINS.mainnet, transport: http(rpcUrl("mainnet"), { timeout: 8000 }) });
  const [decimals, balance] = await Promise.all([
    c.readContract({ address: cfg.token, abi: erc20, functionName: "decimals" }),
    c.readContract({ address: cfg.token, abi: erc20, functionName: "balanceOf", args: [wallet] }),
  ]);
  const min = BRAND.token.minHolding * BigInt(10) ** BigInt(decimals);
  const qualifies = balance >= min;
  const value: TokenTier = {
    wallet,
    token: cfg.token,
    symbol: cfg.symbol,
    decimals,
    balance: balance.toString(),
    minHolding: min.toString(),
    qualifies,
    discountPercent: BRAND.token.discountBps / 100,
    tokensPerCredit: (qualifies ? DISCOUNTED_TOKENS_PER_CREDIT : TOKENS_PER_CREDIT).toString(),
    creditsEnabled: cfg.enabled,
    checkedAt: new Date().toISOString(),
  };
  if (cache.size > 2000) cache.clear();
  cache.set(wallet, { at: Date.now(), value });
  return value;
}
