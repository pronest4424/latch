"use client";
// Talks to the signing-lab worker. Falls back to the main thread if Workers are unavailable.
import { bytesToHex, type Hex } from "viem";
import { labKeygen, labSign, labVerify, type LabScheme } from "./lab-core";

type Req =
  | { op: "keygen"; scheme: LabScheme }
  | { op: "sign"; scheme: LabScheme; digest: Hex; secretKey: Uint8Array }
  | { op: "verify"; scheme: LabScheme; message: Hex; signature: Hex; publicKey: Hex; context?: Uint8Array };

export type PqRequest = Req & { id: number };
export type PqResult = { publicKey: Hex; secretKey: Uint8Array } | { signature: Hex } | { valid: boolean };
export type PqResponse = { id: number; ok: boolean; result?: PqResult; error?: string; ms: number };

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, (r: PqResponse) => void>();

function getWorker(): Worker | null {
  if (worker) return worker;
  if (typeof Worker === "undefined") return null;
  try {
    worker = new Worker(new URL("./pq.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<PqResponse>) => {
      pending.get(e.data.id)?.(e.data);
      pending.delete(e.data.id);
    };
    worker.onerror = () => {
      for (const [id, resolve] of pending) resolve({ id, ok: false, error: "The crypto worker stopped.", ms: 0 });
      pending.clear();
      worker = null;
    };
    return worker;
  } catch {
    return null;
  }
}

function inline(req: PqRequest): PqResponse {
  const t0 = performance.now();
  try {
    let result: PqResult;
    if (req.op === "keygen") {
      const k = labKeygen(req.scheme);
      result = { publicKey: bytesToHex(k.publicKey), secretKey: k.secretKey };
    } else if (req.op === "sign") result = { signature: labSign(req.scheme, req.digest, req.secretKey) };
    else result = { valid: labVerify(req.scheme, req.message, req.signature, req.publicKey, req.context) };
    return { id: req.id, ok: true, result, ms: performance.now() - t0 };
  } catch (e) {
    return { id: req.id, ok: false, error: (e as Error).message, ms: performance.now() - t0 };
  }
}

async function call<T extends PqResult>(req: Req): Promise<{ result: T; ms: number }> {
  const full = { ...req, id: ++seq } as PqRequest;
  const w = getWorker();
  const res = w
    ? await new Promise<PqResponse>((resolve) => {
        pending.set(full.id, resolve);
        w.postMessage(full);
      })
    : inline(full);
  if (!res.ok || !res.result) throw new Error(res.error ?? "Crypto call failed");
  return { result: res.result as T, ms: res.ms };
}

export const pq = {
  keygen: (scheme: LabScheme) => call<{ publicKey: Hex; secretKey: Uint8Array }>({ op: "keygen", scheme }),
  sign: (scheme: LabScheme, digest: Hex, secretKey: Uint8Array) => call<{ signature: Hex }>({ op: "sign", scheme, digest, secretKey }),
  verify: (scheme: LabScheme, message: Hex, signature: Hex, publicKey: Hex, context?: Uint8Array) =>
    call<{ valid: boolean }>({ op: "verify", scheme, message, signature, publicKey, context }),
};
