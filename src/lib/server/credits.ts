import "server-only";
// Off-chain service credits for bulk reports and daily monitors. Credits are a ledger row, not a token: no
// transfers, no yield, no refunds of payments. Payment is one ERC-20 transfer to the treasury, checked on-chain.
// Credits stay off until both the token (LATCH by default) and a treasury are configured; until then the features run
// free with small limits.
import { randomBytes } from "node:crypto";
import { createPublicClient, decodeEventLog, getAddress, http, isAddress, parseAbi, type Address, type Hex } from "viem";
import { BRAND } from "@/lib/brand";
import { CHAINS, rpcUrl } from "@/lib/latch/chains";
import { getDb } from "./db";
import { seal, unseal } from "./auth";

export const TOKENS_PER_CREDIT = BigInt(1000);
export const DISCOUNT_BPS = BigInt(BRAND.token.discountBps);
export const DISCOUNTED_TOKENS_PER_CREDIT = (TOKENS_PER_CREDIT * (BigInt(10_000) - DISCOUNT_BPS)) / BigInt(10_000); // 850
export const CONFIRMATIONS = 12;
export const QUOTE_TTL_MS = 30 * 60_000;
export const FREE_LIMITS = { bulk: 10, monitors: 3 } as const;
export const PAID_LIMITS = { bulk: 10, monitors: 25, creditsPerQuote: 1000 } as const;

const erc20 = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);

export type CreditsConfig = { enabled: boolean; reason: string | null; token: Address | null; treasury: Address | null; symbol: string };

export function creditsConfig(): CreditsConfig {
  const t = BRAND.token.address.trim();
  const r = (process.env.CREDITS_TREASURY ?? "").trim();
  const token = isAddress(t) ? getAddress(t) : null;
  const treasury = isAddress(r) ? getAddress(r) : null;
  let reason: string | null = null;
  if (!t) reason = "No token address is configured, so credits are off.";
  else if (!token) reason = "NEXT_PUBLIC_TOKEN_ADDRESS is not a valid address, so credits are off.";
  else if (!treasury) reason = "No treasury address (CREDITS_TREASURY) is configured, so credits are off.";
  return { enabled: !reason, reason, token, treasury, symbol: BRAND.token.symbol };
}

const client = () => createPublicClient({ chain: CHAINS.mainnet, transport: http(rpcUrl("mainnet"), { timeout: 10_000 }) });

// ---------- ledger ----------

export function creditBalance(wallet: Address): number {
  const r = getDb().prepare("SELECT COALESCE(SUM(delta), 0) AS b FROM credit_ledger WHERE wallet = ?").get(wallet) as { b: number };
  return Number(r.b);
}

export function ledger(wallet: Address, limit = 20) {
  return getDb()
    .prepare("SELECT delta, reason, ref, created_at AS createdAt FROM credit_ledger WHERE wallet = ? ORDER BY id DESC LIMIT ?")
    .all(wallet, limit) as { delta: number; reason: string; ref: string | null; createdAt: string }[];
}

function insert(wallet: Address, delta: number, reason: string, ref: string): boolean {
  try {
    getDb().prepare("INSERT INTO credit_ledger (wallet, delta, reason, ref, created_at) VALUES (?, ?, ?, ?, ?)").run(wallet, delta, reason, ref, new Date().toISOString());
    return true;
  } catch (e) {
    if (/UNIQUE/i.test((e as Error).message)) return false;
    throw e;
  }
}

/** Takes `n` credits if the balance allows. Synchronous, so no other request can spend in between. */
export function spend(wallet: Address, n: number, reason: string, ref: string): boolean {
  if (creditBalance(wallet) < n) return false;
  return insert(wallet, -n, reason, ref);
}

export function refund(wallet: Address, n: number, reason: string, ref: string) {
  insert(wallet, n, reason, ref);
}

export const newRef = (kind: string) => `${kind}:${randomBytes(6).toString("base64url")}`;

// ---------- quotes ----------

export type Quote = {
  v: 1;
  id: string;
  wallet: Address;
  credits: number;
  amount: string; // token base units
  tokensPerCredit: string;
  discounted: boolean;
  balance: string; // snapshot at quote time, base units
  decimals: number;
  token: Address;
  treasury: Address;
  createdAt: number;
  expiresAt: number;
};

export async function makeQuote(wallet: Address, credits: number): Promise<{ quote: Quote; token: string }> {
  const cfg = creditsConfig();
  if (!cfg.enabled || !cfg.token || !cfg.treasury) throw new Error(cfg.reason ?? "Credits are off.");
  const c = client();
  const [decimals, balance] = await Promise.all([
    c.readContract({ address: cfg.token, abi: erc20, functionName: "decimals" }),
    c.readContract({ address: cfg.token, abi: erc20, functionName: "balanceOf", args: [wallet] }),
  ]);
  const unit = BigInt(10) ** BigInt(decimals);
  const discounted = balance >= BRAND.token.minHolding * unit;
  const per = discounted ? DISCOUNTED_TOKENS_PER_CREDIT : TOKENS_PER_CREDIT;
  const now = Date.now();
  const quote: Quote = {
    v: 1,
    id: randomBytes(8).toString("base64url"),
    wallet,
    credits,
    amount: (BigInt(credits) * per * unit).toString(),
    tokensPerCredit: per.toString(),
    discounted,
    balance: balance.toString(),
    decimals,
    token: cfg.token,
    treasury: cfg.treasury,
    createdAt: now,
    expiresAt: now + QUOTE_TTL_MS,
  };
  return { quote, token: seal(quote) };
}

export function openQuote(token: string): Quote | null {
  const q = unseal<Quote>(token);
  return q && q.v === 1 ? q : null;
}

// ---------- payments ----------

export type PaymentResult =
  | { status: "credited"; credits: number; balance: number }
  | { status: "already"; balance: number }
  | { status: "pending"; confirmations: number; needed: number }
  | { status: "rejected"; error: string };

/**
 * Credits a payment once: the tx must contain Transfer(from = the signed-in wallet, to = treasury) logs from the
 * token adding up to at least the quoted amount, mined before the quote expired, with 12+ confirmations.
 */
export async function verifyPayment(wallet: Address, txHash: Hex, quote: Quote): Promise<PaymentResult> {
  const cfg = creditsConfig();
  if (!cfg.enabled || !cfg.token || !cfg.treasury) return { status: "rejected", error: cfg.reason ?? "Credits are off." };
  if (quote.wallet !== wallet) return { status: "rejected", error: "This quote belongs to another wallet." };
  if (quote.token !== cfg.token || quote.treasury !== cfg.treasury) return { status: "rejected", error: "The quote is for a different token or treasury. Get a new quote." };
  const ref = `tx:${txHash.toLowerCase()}`;
  const done = getDb().prepare("SELECT wallet FROM credit_ledger WHERE ref = ?").get(ref) as { wallet: string } | undefined;
  if (done) return done.wallet === wallet ? { status: "already", balance: creditBalance(wallet) } : { status: "rejected", error: "This transaction was already credited to another wallet." };

  const c = client();
  const receipt = await c.getTransactionReceipt({ hash: txHash }).catch(() => null);
  if (!receipt) return { status: "pending", confirmations: 0, needed: CONFIRMATIONS };
  if (receipt.status !== "success") return { status: "rejected", error: "That transaction reverted." };
  const head = await c.getBlockNumber();
  const confirmations = Number(head - receipt.blockNumber) + 1;
  if (confirmations < CONFIRMATIONS) return { status: "pending", confirmations, needed: CONFIRMATIONS };
  const block = await c.getBlock({ blockNumber: receipt.blockNumber });
  if (Number(block.timestamp) * 1000 > quote.expiresAt) return { status: "rejected", error: "The payment was mined after the quote expired. Contact us with the transaction hash." };

  let paid = BigInt(0);
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== cfg.token.toLowerCase()) continue;
    try {
      const ev = decodeEventLog({ abi: erc20, data: log.data, topics: log.topics });
      if (ev.eventName === "Transfer" && getAddress(ev.args.from) === wallet && getAddress(ev.args.to) === cfg.treasury) paid += ev.args.value;
    } catch {}
  }
  if (paid === BigInt(0)) return { status: "rejected", error: `No ${cfg.symbol} transfer from your wallet to the treasury in that transaction.` };
  if (paid < BigInt(quote.amount)) return { status: "rejected", error: "The transfer is smaller than the quoted amount." };
  if (!insert(wallet, quote.credits, `payment ${quote.credits} credit${quote.credits === 1 ? "" : "s"} (quote ${quote.id})`, ref))
    return { status: "already", balance: creditBalance(wallet) };
  return { status: "credited", credits: quote.credits, balance: creditBalance(wallet) };
}

// ---------- monitors (table rows) ----------

export type MonitorRow = {
  id: string;
  wallet: string;
  network: string;
  address: string;
  last_score: number | null;
  last_summary: string | null;
  last_checked_at: string | null;
  alert: string | null;
  created_at: string;
};

export function listMonitors(wallet: Address) {
  return (getDb().prepare("SELECT * FROM monitors WHERE wallet = ? ORDER BY created_at").all(wallet) as MonitorRow[]).map(publicMonitor);
}

export function getMonitor(id: string) {
  return (getDb().prepare("SELECT * FROM monitors WHERE id = ?").get(id) as MonitorRow | undefined) ?? null;
}

export function publicMonitor(m: MonitorRow) {
  return {
    id: m.id,
    network: m.network,
    address: m.address,
    score: m.last_score,
    summary: m.last_summary,
    lastCheckedAt: m.last_checked_at,
    alert: m.alert,
    createdAt: m.created_at,
  };
}
