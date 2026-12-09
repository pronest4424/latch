// Signing lab logic with no React and no DOM: keygen, digest, sign, verify, tamper and bit flip.
// Runs in the Web Worker, on the main thread as a fallback, and in Node for tests.
import { ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { bytesToHex, getAddress, hexToBytes, isAddress, isHex, keccak256, type Address, type Hex } from "viem";
import { ACTION, CONTEXT_BYTES, accountDigest, controllerDigest, opId, type Call } from "@/lib/latch/digest";
import { keygen, signDigest, verifyDigest, type Scheme } from "@/lib/latch/pq";

export type LabScheme = Scheme | "ml-dsa-65" | "ml-dsa-87";

/** FIPS 204/205 parameter facts. Only the first two are verified by Latch contracts. */
export const LAB_SCHEMES: Record<
  LabScheme,
  { label: string; standard: string; latch: boolean; pk: number; sk: number; sig: number; seed: number; category: number }
> = {
  "ml-dsa-44": { label: "ML-DSA-44", standard: "FIPS 204", latch: true, pk: 1312, sk: 2560, sig: 2420, seed: 32, category: 2 },
  "slh-dsa-sha2-128s": { label: "SLH-DSA-SHA2-128s", standard: "FIPS 205", latch: true, pk: 32, sk: 64, sig: 7856, seed: 48, category: 1 },
  "ml-dsa-65": { label: "ML-DSA-65", standard: "FIPS 204", latch: false, pk: 1952, sk: 4032, sig: 3309, seed: 32, category: 3 },
  "ml-dsa-87": { label: "ML-DSA-87", standard: "FIPS 204", latch: false, pk: 2592, sk: 4896, sig: 4627, seed: 32, category: 5 },
};

const isLatch = (s: LabScheme): s is Scheme => s === "ml-dsa-44" || s === "slh-dsa-sha2-128s";
const comparison = (s: LabScheme) => (s === "ml-dsa-65" ? ml_dsa65 : ml_dsa87);

export function randomSeed(scheme: LabScheme): Uint8Array {
  const seed = new Uint8Array(LAB_SCHEMES[scheme].seed);
  crypto.getRandomValues(seed);
  return seed;
}

export function labKeygen(scheme: LabScheme, seed = randomSeed(scheme)) {
  if (isLatch(scheme)) {
    const k = keygen(scheme, seed);
    return { publicKey: k.publicKey, secretKey: k.secretKey };
  }
  const k = comparison(scheme).keygen(seed);
  return { publicKey: k.publicKey, secretKey: k.secretKey };
}

/** Signs a 32-byte digest in FIPS pure mode with context latch/v1. */
export function labSign(scheme: LabScheme, digest: Hex, secretKey: Uint8Array): Hex {
  if (isLatch(scheme)) return signDigest(scheme, digest, secretKey);
  return bytesToHex(comparison(scheme).sign(hexToBytes(digest), secretKey, { context: CONTEXT_BYTES }));
}

export function labVerify(scheme: LabScheme, message: Hex, sig: Hex, publicKey: Hex | Uint8Array, context: Uint8Array = CONTEXT_BYTES): boolean {
  if (isLatch(scheme)) return verifyDigest(scheme, message, sig, publicKey, context);
  try {
    const pk = typeof publicKey === "string" ? hexToBytes(publicKey) : publicKey;
    return comparison(scheme).verify(hexToBytes(sig), hexToBytes(message), pk, { context });
  } catch {
    return false;
  }
}

// ---------- The operation being signed ----------

export type CallInput = { target: string; value: string; data: string };

export type LabOp =
  | { kind: "account"; chainId: string; account: string; nonce: string; deadline: string; calls: CallInput[] }
  | {
      kind: "controller";
      chainId: string;
      controller: string;
      nonce: string;
      action: "queue" | "cancel";
      target: string;
      value: string;
      data: string;
      salt: string;
    };

const uint = (v: string, name: string) => {
  if (!/^\d+$/.test(v.trim())) throw new Error(`${name} must be a whole number`);
  return BigInt(v.trim());
};
const addr = (v: string, name: string): Address => {
  if (!isAddress(v.trim())) throw new Error(`${name} must be an address (0x + 40 hex)`);
  return getAddress(v.trim());
};
const hex = (v: string, name: string): Hex => {
  const s = v.trim() || "0x";
  if (!isHex(s) || s.length % 2) throw new Error(`${name} must be 0x-prefixed hex with whole bytes`);
  return s as Hex;
};
const b32 = (v: string, name: string): Hex => {
  const s = hex(v, name);
  if (s.length !== 66) throw new Error(`${name} must be 32 bytes`);
  return s;
};

export function parseCalls(calls: CallInput[]): Call[] {
  return calls.map((c, i) => ({ target: addr(c.target, `call ${i + 1} target`), value: uint(c.value || "0", `call ${i + 1} value`), data: hex(c.data, `call ${i + 1} data`) }));
}

/** keccak256 digest exactly as docs/spec.md defines it. Throws a readable error on bad input. */
export function digestOf(op: LabOp): Hex {
  if (op.kind === "account") {
    return accountDigest({
      chainId: uint(op.chainId, "chain id"),
      account: addr(op.account, "account"),
      nonce: uint(op.nonce, "nonce"),
      deadline: uint(op.deadline, "deadline"),
      calls: parseCalls(op.calls),
    });
  }
  const id = opId({ target: addr(op.target, "target"), value: uint(op.value || "0", "value"), data: hex(op.data, "data"), salt: b32(op.salt, "salt") });
  return controllerDigest({
    chainId: uint(op.chainId, "chain id"),
    controller: addr(op.controller, "controller"),
    nonce: uint(op.nonce, "nonce"),
    action: op.action === "cancel" ? ACTION.CANCEL : ACTION.QUEUE,
    opId: id,
  });
}

export type TamperField = "value" | "nonce" | "chainId" | "target" | "data" | "deadline" | "action";

export function tamperFields(op: LabOp): TamperField[] {
  return op.kind === "account" ? ["value", "nonce", "chainId", "target", "data", "deadline"] : ["value", "nonce", "chainId", "target", "data", "action"];
}

const bump = (v: string) => (BigInt(v.trim() || "0") + BigInt(1)).toString();
const otherAddress = (a: string) => {
  const clean = a.trim().toLowerCase();
  const last = clean.slice(-1);
  return getAddress(clean.slice(0, -1) + (last === "0" ? "1" : "0"));
};
const otherData = (d: string) => {
  const s = d.trim() || "0x";
  if (s === "0x") return "0x00";
  const last = parseInt(s.slice(-2), 16);
  return s.slice(0, -2) + ((last ^ 1) & 0xff).toString(16).padStart(2, "0");
};

/** A copy of the operation with one field changed the smallest possible amount, and a line saying what changed. */
export function tamper(op: LabOp, field: TamperField): { op: LabOp; change: string } {
  if (op.kind === "account") {
    const c0 = op.calls[0] ?? { target: op.account, value: "0", data: "0x" };
    const calls = [...op.calls];
    switch (field) {
      case "value":
        calls[0] = { ...c0, value: bump(c0.value) };
        return { op: { ...op, calls }, change: `call 1 value ${c0.value || 0} to ${calls[0].value} wei` };
      case "target":
        calls[0] = { ...c0, target: otherAddress(c0.target) };
        return { op: { ...op, calls }, change: `call 1 target to ${calls[0].target}` };
      case "data":
        calls[0] = { ...c0, data: otherData(c0.data) };
        return { op: { ...op, calls }, change: `call 1 data, last byte flipped (${calls[0].data.slice(-4)})` };
      case "nonce":
        return { op: { ...op, nonce: bump(op.nonce) }, change: `nonce ${op.nonce} to ${bump(op.nonce)}` };
      case "chainId": {
        const next = op.chainId.trim() === "4663" ? "46630" : "4663";
        return { op: { ...op, chainId: next }, change: `chain id ${op.chainId} to ${next}` };
      }
      case "deadline":
        return { op: { ...op, deadline: bump(op.deadline) }, change: `deadline ${op.deadline} to ${bump(op.deadline)}` };
      default:
        return { op, change: "nothing" };
    }
  }
  switch (field) {
    case "value":
      return { op: { ...op, value: bump(op.value) }, change: `value ${op.value || 0} to ${bump(op.value)} wei` };
    case "target":
      return { op: { ...op, target: otherAddress(op.target) }, change: `target to ${otherAddress(op.target)}` };
    case "data":
      return { op: { ...op, data: otherData(op.data) }, change: `data, last byte flipped` };
    case "nonce":
      return { op: { ...op, nonce: bump(op.nonce) }, change: `nonce ${op.nonce} to ${bump(op.nonce)}` };
    case "chainId": {
      const next = op.chainId.trim() === "4663" ? "46630" : "4663";
      return { op: { ...op, chainId: next }, change: `chain id ${op.chainId} to ${next}` };
    }
    case "action": {
      const next = op.action === "queue" ? "cancel" : "queue";
      return { op: { ...op, action: next }, change: `action ${op.action} to ${next}` };
    }
    default:
      return { op, change: "nothing" };
  }
}

/** Flips one bit (bit 0 by default) of byte `index` in a hex string. */
export function flipBit(sig: Hex, index: number, bit = 0): Hex {
  const bytes = hexToBytes(sig);
  if (index < 0 || index >= bytes.length) throw new Error(`byte index must be 0 to ${bytes.length - 1}`);
  bytes[index] ^= 1 << bit;
  return bytesToHex(bytes);
}

export function keyIdOf(pk: Uint8Array | Hex): Hex {
  return keccak256(pk);
}

/** Which Latch scheme a signature length belongs to. */
export function schemeFromSigLength(bytes: number): Scheme | null {
  if (bytes === 2420) return "ml-dsa-44";
  if (bytes === 7856) return "slh-dsa-sha2-128s";
  return null;
}
