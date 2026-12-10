import "server-only";
// Live proof that the deployed verifiers work: a fresh key signs a fresh random digest here, and the contract on the
// chain checks it with eth_call (free, no transaction). A copy with one flipped byte must be refused. Cached 10 min.
import { randomBytes } from "node:crypto";
import { bytesToHex, createPublicClient, http, type Address, type Hex } from "viem";
import { deployments } from "../deployments";
import { mldsa44VerifierAbi, slhVerifierAbi } from "../latch/abi";
import { CHAINS, rpcUrl, type NetworkName } from "../latch/chains";
import { CONTEXT_BYTES } from "../latch/digest";
import { keygen, signDigest, type Scheme } from "../latch/pq";

export type SignatureCheck = {
  network: NetworkName;
  scheme: Scheme;
  contract: "MLDSA44Verifier" | "SLHDSASha2128sVerifier";
  address: Address;
  digest: Hex;
  publicKeyBytes: number;
  signatureBytes: number;
  validAccepted: boolean | null;
  tamperedRefused: boolean | null;
  block: string | null;
  latencyMs: number | null;
  error: string | null;
};

const TTL = 10 * 60_000;
let cache: { at: number; value: SignatureCheck[] } | null = null;
let inflight: Promise<SignatureCheck[]> | null = null;

const flip = (sig: Hex): Hex => {
  const b = Buffer.from(sig.slice(2), "hex");
  b[b.length >> 1] ^= 0x01;
  return `0x${b.toString("hex")}`;
};

async function one(network: NetworkName, scheme: Scheme): Promise<SignatureCheck | null> {
  const contract = scheme === "ml-dsa-44" ? "MLDSA44Verifier" : "SLHDSASha2128sVerifier";
  const address = deployments()[network]?.contracts?.[contract]?.address;
  if (!address) return null;
  const key = keygen(scheme, new Uint8Array(randomBytes(scheme === "ml-dsa-44" ? 32 : 48)));
  const digest = bytesToHex(new Uint8Array(randomBytes(32)));
  const sig = signDigest(scheme, digest, key.secretKey);
  const pk = bytesToHex(key.publicKey);
  const base = {
    network,
    scheme,
    contract,
    address,
    digest,
    publicKeyBytes: key.publicKey.length,
    signatureBytes: (sig.length - 2) / 2,
  } as const;
  const client = createPublicClient({ chain: CHAINS[network], transport: http(rpcUrl(network), { timeout: 20_000, retryCount: 1 }) });
  const t0 = performance.now();
  try {
    const block = await client.getBlockNumber();
    const call = (s: Hex) =>
      scheme === "ml-dsa-44"
        ? client.readContract({ address, abi: mldsa44VerifierAbi, functionName: "verify", args: [pk, digest, bytesToHex(CONTEXT_BYTES), s], blockNumber: block })
        : client.readContract({ address, abi: slhVerifierAbi, functionName: "verify", args: [pk, digest, bytesToHex(CONTEXT_BYTES), s], blockNumber: block });
    const [good, bad] = await Promise.all([call(sig), call(flip(sig)).catch(() => false)]);
    return {
      ...base,
      validAccepted: good === true,
      tamperedRefused: bad !== true,
      block: block.toString(),
      latencyMs: Math.round(performance.now() - t0),
      error: null,
    };
  } catch (e) {
    return { ...base, validAccepted: null, tamperedRefused: null, block: null, latencyMs: null, error: (e as Error).message.split("\n")[0].slice(0, 200) };
  }
}

/** One ML-DSA-44 and one SLH-DSA check per network that has verifiers deployed. */
export async function signatureChecks(): Promise<{ checkedAt: string; results: SignatureCheck[] }> {
  if (cache && Date.now() - cache.at < TTL) return { checkedAt: new Date(cache.at).toISOString(), results: cache.value };
  inflight ??= (async () => {
    const jobs = (["mainnet", "testnet"] as NetworkName[]).flatMap((n) => [one(n, "ml-dsa-44"), one(n, "slh-dsa-sha2-128s")]);
    const value = (await Promise.all(jobs)).filter((x): x is SignatureCheck => x !== null);
    cache = { at: Date.now(), value };
    return value;
  })().finally(() => {
    inflight = null;
  });
  const results = await inflight;
  return { checkedAt: new Date(cache?.at ?? Date.now()).toISOString(), results };
}
