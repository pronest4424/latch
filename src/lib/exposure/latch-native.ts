// Latch's own exposure check, behind the ExposureProvider interface: the same rule the authority inspector uses.
// An EVM account's secp256k1 public key is on-chain once it has sent a transaction (its nonce is above 0; an
// EIP-7702 authorization also raises the nonce). We read Robinhood Chain and Base. Bitcoin is not read: "unknown".
// What this does NOT read: permits or gasless transfers signed by the key but submitted by someone else, other chains,
// and off-chain signatures. So "not exposed" is partial here too.
import { createPublicClient, fallback, formatEther, getAddress, http, type PublicClient } from "viem";
import { rpcUrls } from "../latch/chains";
import type { ExposureChain, ExposureOpinion, ExposureProvider } from "./types";
import { validAddress } from "./types";

const BASE_RPCS = () => [process.env.RPC_BASE?.trim(), "https://base-rpc.publicnode.com", "https://base.drpc.org"].filter((u): u is string => !!u);

export class LatchNativeProvider implements ExposureProvider {
  readonly source = "latch" as const;
  private clients = new Map<ExposureChain, PublicClient>();

  supports(chain: ExposureChain) {
    return chain === "robinhood" || chain === "base";
  }

  private client(chain: ExposureChain): PublicClient {
    let c = this.clients.get(chain);
    if (!c) {
      const urls = chain === "robinhood" ? rpcUrls("mainnet") : BASE_RPCS();
      c = createPublicClient({ transport: fallback(urls.map((u) => http(u, { timeout: 15_000, retryCount: 1 }))) }) as PublicClient;
      this.clients.set(chain, c);
    }
    return c;
  }

  async check(raw: string, chain: ExposureChain): Promise<ExposureOpinion> {
    const checkedAt = new Date().toISOString();
    const t0 = Date.now();
    if (!this.supports(chain) || !validAddress(raw, chain))
      return {
        address: raw,
        chain,
        exposed: "unknown",
        confidence: "none",
        reasons: [chain === "bitcoin" ? "not_read: Latch does not read Bitcoin" : "bad_address: not an EVM address"],
        source: "latch",
        checkedAt,
      };
    const address = getAddress(raw);
    const c = this.client(chain);
    const [code, nonce, balance] = await Promise.all([c.getCode({ address }), c.getTransactionCount({ address }), c.getBalance({ address })]);
    const delegated = !!code && code.startsWith("0xef0100");
    const contract = !!code && code !== "0x" && !delegated;
    const symbol = "ETH";
    const base = { address, chain, source: "latch" as const, checkedAt, balance: `${formatEther(balance)} ${symbol}`, latencyMs: Date.now() - t0 };
    if (contract)
      return { ...base, exposed: "unknown", confidence: "none", addressType: "contract", reasons: ["contract: a contract has no key of its own; the inspector follows who controls it"] };
    if (nonce > 0)
      return {
        ...base,
        exposed: true,
        confidence: "certain",
        addressType: delegated ? "eip7702_eoa" : "eoa",
        reasons: [`sent_transaction: nonce ${nonce} on ${chain === "robinhood" ? "Robinhood Chain" : "Base"}${delegated ? " (EIP-7702 delegated)" : ""}`],
      };
    return {
      ...base,
      exposed: false,
      confidence: "partial",
      addressType: delegated ? "eip7702_eoa" : "eoa",
      reasons: ["no_transaction: nonce 0 here; permits, other chains and off-chain signatures are not read"],
    };
  }
}
