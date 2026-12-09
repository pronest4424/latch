// Thin wrappers over @noble/post-quantum with the Latch context string. Works in Node and the browser.
import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";
import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";
import { bytesToHex, hexToBytes, keccak256, type Hex } from "viem";
import { CONTEXT_BYTES } from "./digest";

export type Scheme = "ml-dsa-44" | "slh-dsa-sha2-128s";

export const SCHEMES: Record<
  Scheme,
  { label: string; standard: string; seedBytes: number; publicKeyBytes: number; signatureBytes: number; family: string }
> = {
  "ml-dsa-44": {
    label: "ML-DSA-44",
    standard: "NIST FIPS 204",
    seedBytes: 32,
    publicKeyBytes: 1312,
    signatureBytes: 2420,
    family: "Module lattice (Module-LWE / Module-SIS)",
  },
  "slh-dsa-sha2-128s": {
    label: "SLH-DSA-SHA2-128s",
    standard: "NIST FIPS 205",
    seedBytes: 48,
    publicKeyBytes: 32,
    signatureBytes: 7856,
    family: "Stateless hash-based (SHA-256 hypertree)",
  },
};

const impl = (s: Scheme) => (s === "ml-dsa-44" ? ml_dsa44 : slh_dsa_sha2_128s);

const toBytes = (v: Hex | Uint8Array) => (typeof v === "string" ? hexToBytes(v) : v);

export function keygen(scheme: Scheme, seed: Uint8Array) {
  if (seed.length !== SCHEMES[scheme].seedBytes) throw new Error(`${scheme}: seed must be ${SCHEMES[scheme].seedBytes} bytes`);
  const k = impl(scheme).keygen(seed);
  return { publicKey: k.publicKey, secretKey: k.secretKey, keyId: keccak256(k.publicKey) };
}

/** Signs a 32-byte digest in FIPS pure mode with context "latch/v1". */
export function signDigest(scheme: Scheme, digest: Hex | Uint8Array, secretKey: Uint8Array): Hex {
  const msg = toBytes(digest);
  if (msg.length !== 32) throw new Error("signDigest: digest must be 32 bytes");
  return bytesToHex(impl(scheme).sign(msg, secretKey, { context: CONTEXT_BYTES }));
}

export function verifyDigest(
  scheme: Scheme,
  digest: Hex | Uint8Array,
  signature: Hex | Uint8Array,
  publicKey: Hex | Uint8Array,
  context: Uint8Array = CONTEXT_BYTES,
): boolean {
  try {
    return impl(scheme).verify(toBytes(signature), toBytes(digest), toBytes(publicKey), { context });
  } catch {
    return false;
  }
}

export function keyId(publicKey: Hex | Uint8Array): Hex {
  return keccak256(toBytes(publicKey));
}
