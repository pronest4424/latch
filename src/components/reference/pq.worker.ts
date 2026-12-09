// Web Worker for the signing lab: SLH-DSA signing takes about a second, so all heavy maths runs here and the page
// stays responsive. Keys live only in this tab's memory.
import { bytesToHex } from "viem";
import { labKeygen, labSign, labVerify, type LabScheme } from "./lab-core";
import type { PqRequest, PqResponse } from "./pq-client";

const ctx = self as unknown as { onmessage: ((e: MessageEvent<PqRequest>) => void) | null; postMessage: (m: PqResponse) => void };

ctx.onmessage = (e) => {
  const req = e.data;
  const t0 = performance.now();
  try {
    let result: PqResponse["result"];
    if (req.op === "keygen") {
      const k = labKeygen(req.scheme as LabScheme);
      result = { publicKey: bytesToHex(k.publicKey), secretKey: k.secretKey };
    } else if (req.op === "sign") {
      result = { signature: labSign(req.scheme, req.digest, req.secretKey) };
    } else {
      result = { valid: labVerify(req.scheme, req.message, req.signature, req.publicKey, req.context) };
    }
    ctx.postMessage({ id: req.id, ok: true, result, ms: performance.now() - t0 });
  } catch (err) {
    ctx.postMessage({ id: req.id, ok: false, error: (err as Error).message, ms: performance.now() - t0 });
  }
};
