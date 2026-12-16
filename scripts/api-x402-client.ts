// Minimal x402 v2 client for the Latch API (exact scheme, USDG on Robinhood Chain), used for tests and as an example.
// It calls an endpoint; on 402 it signs the EIP-3009 transferWithAuthorization the server asks for and retries with
// PAYMENT-SIGNATURE. The key comes from the environment (X402_PAYER_KEY), never from the command line.
//
//   X402_PAYER_KEY=0x... npx tsx scripts/api-x402-client.ts "https://www.latchlabs.tech/api/v1/exposure-score?address=0x..."
import { randomBytes } from "node:crypto";
import { getAddress, toHex, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

export type Requirements = { scheme: string; network: string; amount: string; asset: string; payTo: string; maxTimeoutSeconds: number; extra: { name: string; version: string } };

const decode = (h: string | null) => (h ? JSON.parse(Buffer.from(h, "base64").toString("utf8")) : null);
const encode = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64");

/** Builds the PAYMENT-SIGNATURE header for one requirement. `tweak` lets tests break one field. */
export async function paymentHeader(key: Hex, req: Requirements, tweak: { value?: string; validBefore?: number; to?: string } = {}) {
  const account = privateKeyToAccount(key);
  const chainId = Number(req.network.split(":")[1]);
  const now = Math.floor(Date.now() / 1000);
  const authorization = {
    from: account.address,
    to: getAddress(tweak.to ?? req.payTo),
    value: tweak.value ?? req.amount,
    // Ten minutes of slack, as the reference x402 client does, so a node clock a little behind still accepts it.
    validAfter: String(now - 600),
    validBefore: String(tweak.validBefore ?? now + req.maxTimeoutSeconds),
    nonce: toHex(randomBytes(32)),
  };
  const signature = await account.signTypedData({
    domain: { name: req.extra.name, version: req.extra.version, chainId, verifyingContract: getAddress(req.asset) },
    types: {
      TransferWithAuthorization: [
        { name: "from", type: "address" },
        { name: "to", type: "address" },
        { name: "value", type: "uint256" },
        { name: "validAfter", type: "uint256" },
        { name: "validBefore", type: "uint256" },
        { name: "nonce", type: "bytes32" },
      ],
    },
    primaryType: "TransferWithAuthorization",
    message: { ...authorization, value: BigInt(authorization.value), validAfter: BigInt(authorization.validAfter), validBefore: BigInt(authorization.validBefore), nonce: authorization.nonce as Hex },
  });
  return encode({ x402Version: 2, accepted: req, payload: { signature, authorization } });
}

export async function call(url: string, init: RequestInit = {}) {
  const res = await fetch(url, init);
  return { status: res.status, body: await res.json().catch(() => null), required: decode(res.headers.get("payment-required")), settlement: decode(res.headers.get("payment-response")) };
}

async function main() {
  const url = process.argv[2];
  const key = process.env.X402_PAYER_KEY as Hex | undefined;
  if (!url || !key) throw new Error('usage: X402_PAYER_KEY=0x... npx tsx scripts/api-x402-client.ts "<url>"');
  let r = await call(url);
  if (r.status === 402 && r.required?.accepts?.[0]) {
    const req = r.required.accepts[0] as Requirements;
    console.error(`paying ${Number(req.amount) / 1e6} USDG to ${req.payTo} on ${req.network}`);
    r = await call(url, { headers: { "PAYMENT-SIGNATURE": await paymentHeader(key, req) } });
  }
  console.log(JSON.stringify({ status: r.status, settlement: r.settlement, body: r.body }, null, 2));
}

if (process.argv[1]?.endsWith("api-x402-client.ts")) main().catch((e) => (console.error(e.message), process.exit(1)));
