import "server-only";
// Exposure checker: is this address's control behind an ECDSA key whose public key is already on-chain?
// Live RPC reads only. Robinhood contracts go through the authority inspector; other chains get an honest
// "contract" answer because we only inspect authority on Robinhood Chain.
import { createPublicClient, fallback, formatEther, getAddress, http, type Address } from "viem";
import { rpcUrl } from "../latch/chains";
import { runInspection } from "./inspections";

export type ExposureNetwork = {
  id: "mainnet" | "testnet" | "ethereum" | "arbitrum" | "base" | "optimism" | "avalanche";
  name: string;
  chainId: number;
  symbol: string;
  explorer: string;
  rpcs: () => string[];
  robinhood: boolean;
};

const env = (k: string) => process.env[k]?.trim() || null;
const list = (...u: (string | null)[]) => u.filter((x): x is string => !!x);

export const EXPOSURE_NETWORKS: ExposureNetwork[] = [
  { id: "mainnet", name: "Robinhood Chain", chainId: 4663, symbol: "ETH", explorer: "https://robinhoodchain.blockscout.com", rpcs: () => [rpcUrl("mainnet")], robinhood: true },
  { id: "testnet", name: "Robinhood Chain Testnet", chainId: 46630, symbol: "ETH", explorer: "https://explorer.testnet.chain.robinhood.com", rpcs: () => [rpcUrl("testnet")], robinhood: true },
  { id: "ethereum", name: "Ethereum", chainId: 1, symbol: "ETH", explorer: "https://etherscan.io", rpcs: () => list(env("RPC_ETHEREUM"), "https://ethereum-rpc.publicnode.com", "https://eth.drpc.org"), robinhood: false },
  { id: "arbitrum", name: "Arbitrum One", chainId: 42161, symbol: "ETH", explorer: "https://arbiscan.io", rpcs: () => list(env("RPC_ARBITRUM"), "https://arbitrum-one-rpc.publicnode.com", "https://arbitrum.drpc.org"), robinhood: false },
  { id: "base", name: "Base", chainId: 8453, symbol: "ETH", explorer: "https://basescan.org", rpcs: () => list(env("RPC_BASE"), "https://base-rpc.publicnode.com", "https://base.drpc.org"), robinhood: false },
  { id: "optimism", name: "OP Mainnet", chainId: 10, symbol: "ETH", explorer: "https://optimistic.etherscan.io", rpcs: () => list(env("RPC_OPTIMISM"), "https://optimism-rpc.publicnode.com", "https://optimism.drpc.org"), robinhood: false },
  { id: "avalanche", name: "Avalanche C-Chain", chainId: 43114, symbol: "AVAX", explorer: "https://snowtrace.io", rpcs: () => list(env("RPC_AVALANCHE"), "https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org"), robinhood: false },
];

export type AccountType = "eoa" | "eoa-7702" | "contract" | "unused";
export type Verdict = "exposed" | "not-yet-exposed" | "depends-on-keys" | "pq-controlled" | "no-key-authority";

export type ExposureResult = {
  address: Address;
  network: ExposureNetwork["id"];
  networkName: string;
  chainId: number;
  block: string;
  accountType: AccountType;
  verdict: Verdict;
  headline: string;
  explanation: string;
  caveats: string[];
  nextStep: { text: string; href?: string };
  balance: string;
  symbol: string;
  txCount: number;
  explorerUrl: string;
  inspectionId?: string;
  checkedAt: string;
};

export function findNetwork(id: unknown) {
  return EXPOSURE_NETWORKS.find((n) => n.id === id) ?? null;
}

export async function checkExposure(net: ExposureNetwork, raw: string): Promise<ExposureResult> {
  const address = getAddress(raw);
  const client = createPublicClient({
    transport: fallback(net.rpcs().map((u) => http(u, { timeout: 10_000, retryCount: 0 }))),
  });
  const [chainId, block, code, txCount, balanceWei] = await Promise.all([
    client.getChainId(),
    client.getBlockNumber(),
    client.getCode({ address }),
    client.getTransactionCount({ address }),
    client.getBalance({ address }),
  ]);
  if (chainId !== net.chainId) throw new Error(`The RPC answered for chain ${chainId}, not ${net.chainId}.`);

  const base = {
    address,
    network: net.id,
    networkName: net.name,
    chainId,
    block: block.toString(),
    balance: formatEther(balanceWei),
    symbol: net.symbol,
    txCount,
    explorerUrl: `${net.explorer}/address/${address}`,
    checkedAt: new Date().toISOString(),
  };
  const has = balanceWei > BigInt(0);
  const isEmpty = !code || code === "0x";

  if (isEmpty && txCount === 0 && !has) {
    return {
      ...base,
      accountType: "unused",
      verdict: "not-yet-exposed",
      headline: "Unused address: nothing on-chain yet",
      explanation: `No code, no sent transactions and no ${net.symbol} on ${net.name}. If someone holds its key, only the address (a hash of the public key) is known.`,
      caveats: ["Tokens and NFTs are not checked.", "The same key may have signed on another chain, which would publish its public key there."],
      nextStep: { text: "Check the same address on the other networks you use." },
    };
  }

  if (isEmpty) {
    const sent = txCount > 0;
    return {
      ...base,
      accountType: "eoa",
      verdict: sent ? "exposed" : "not-yet-exposed",
      headline: sent ? "Public key exposed: this wallet has signed on-chain" : "Public key not exposed yet",
      explanation: sent
        ? `This wallet has sent ${txCount} transaction${txCount === 1 ? "" : "s"} on ${net.name}. Each one carries an ECDSA signature from which anyone can recover the secp256k1 public key. A large enough quantum computer running Shor's algorithm could derive the private key from it and move everything this key controls.`
        : `This wallet holds ${trim(base.balance)} ${net.symbol} but has never sent a transaction on ${net.name}, so only its address (a Keccak-256 hash of the public key) is public. Its first transaction will publish the public key.`,
      caveats: [
        "Tokens and NFTs are not checked.",
        sent ? "Moving funds to a new ECDSA wallet only helps until that wallet signs." : "The same key may already have signed on another chain, which publishes the public key everywhere.",
        "Nobody has a quantum computer that can do this today; this is about where the key stands when one exists.",
      ],
      nextStep: { text: "Move long-held value to a post-quantum account (Latch, on Robinhood Chain).", href: "/console/accounts" },
    };
  }

  if (code.startsWith("0xef0100")) {
    return {
      ...base,
      accountType: "eoa-7702",
      verdict: "exposed",
      headline: "Delegated wallet (EIP-7702): the ECDSA key is exposed and still in charge",
      explanation: `This wallet delegates to contract code at 0x${code.slice(8, 48)}. Setting a delegation needs an ECDSA-signed authorization, which publishes the public key, and the original key can still sign transactions and re-delegate at any time.`,
      caveats: ["The delegated code may add rules, but it cannot remove the original key's power.", "Tokens and NFTs are not checked."],
      nextStep: { text: "Move long-held value to a post-quantum account.", href: "/console/accounts" },
    };
  }

  if (!net.robinhood) {
    return {
      ...base,
      accountType: "contract",
      verdict: "depends-on-keys",
      headline: "Contract: its safety depends on the keys that control it",
      explanation: `A contract has no private key of its own. Whether it is exposed depends on its owner, admins and upgrade authority. We follow that authority graph on Robinhood Chain only, so on ${net.name} we stop here.`,
      caveats: ["We did not read owner(), roles or proxy slots on this network.", "A contract with no admin at all has no key to steal."],
      nextStep: { text: "If the same contract is deployed on Robinhood Chain, run the inspector there.", href: "/console/inspect" },
    };
  }

  const r = await runInspection(net.id as "mainnet" | "testnet", address);
  const ecdsa = r.nodes.filter((n) => n.kind === "eoa");
  const exposed = ecdsa.filter((n) => n.exposure === "ecdsa-exposed");
  const pq = r.nodes.some((n) => n.exposure === "pq");
  const reportHref = `/console/inspections/${r.id}`;
  if (!ecdsa.length) {
    return {
      ...base,
      accountType: "contract",
      verdict: pq ? "pq-controlled" : "no-key-authority",
      headline: pq ? "Post-quantum controlled" : "No key-held authority found",
      explanation: pq
        ? "Every authority path we could follow ends in a Latch post-quantum key (ML-DSA, NIST FIPS 204)."
        : "We found no owner, admin, role holder or Safe owner that a key controls.",
      caveats: ["Roles that are not enumerable on-chain may still exist.", "Re-check after any upgrade."],
      nextStep: { text: "Open the full authority report.", href: reportHref },
      inspectionId: r.id,
    };
  }
  return {
    ...base,
    accountType: "contract",
    verdict: "depends-on-keys",
    headline: `Controlled by ${ecdsa.length} ECDSA key${ecdsa.length === 1 ? "" : "s"}, ${exposed.length} already exposed`,
    explanation: `${r.summary} Whoever can derive ${ecdsa.length === 1 ? "that key" : "those keys"} controls this contract.`,
    caveats: ["Roles that are not enumerable on-chain may still exist.", `Exposure score ${r.score}/100 at block ${r.block}.`],
    nextStep: { text: "Open the authority report and its fix plan.", href: reportHref },
    inspectionId: r.id,
  };
}

function trim(s: string) {
  const [i, f = ""] = s.split(".");
  return f ? `${i}.${f.slice(0, 6).replace(/0+$/, "") || "0"}` : i;
}
