import "server-only";
// Proofs for LatchZKAccount from the console. The browser signs an operation with the account's ML-DSA-44 key; this
// module checks everything it can on-chain, stores a job and asks GitHub Actions to prove it
// (.github/workflows/zk-account-proof.yml, the same guest and checks as research/zk-mldsa-groth16). The workflow
// fetches the job's input here and posts the proof back. A posted proof is only accepted after the account's own proof
// verifier accepts it in an eth_call, so the result endpoint needs no secret. Whether a run failed is read from GitHub
// with the server's token, never taken from a caller.
//
// Env (Railway): ZK_PROVER_GITHUB_TOKEN = fine-grained token for ZK_PROVER_REPO with "Actions: read and write" only.
// Without it, requests are refused with 503 and nothing else changes.
import { randomBytes } from "node:crypto";
import { getAddress, isAddress, isHex, keccak256, stringToBytes, type Address, type Hex } from "viem";
import { deployments } from "../deployments";
import { zkAccountAbi, proofVerifierAbi } from "../latch/abi";
import { verifyDigest } from "../latch/pq";
import type { NetworkName } from "../latch/chains";
import { clientFor, isOfficialLatchProxy } from "../inspect/inspect";
import { getDb, logActivity } from "./db";

const KIND_ZK = keccak256(stringToBytes("latch.zkaccount.v1"));
const WORKFLOW = "zk-account-proof.yml";
const MIN_LEAD_S = 2 * 3600; // proving takes ~40 min; the deadline must leave room for it and for sending
const MAX_LEAD_S = 30 * 86400;
const RUN_TIMEOUT_MS = 3 * 3600_000;
const MAX_CALLS = 16;
const MAX_DATA_BYTES = 16_384;

export type ZkCall = { target: Address; value: string; data: Hex };
export type ZkJobStatus = "queued" | "proving" | "ready" | "failed";
export type ZkJob = {
  id: string;
  network: NetworkName;
  account: Address;
  calls: ZkCall[];
  deadline: number;
  nonce: string;
  digest: Hex;
  status: ZkJobStatus;
  proof: Hex | null;
  proveSeconds: number | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
};

export class ZkProofError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

function db() {
  const d = getDb();
  d.exec(`CREATE TABLE IF NOT EXISTS zk_proof_jobs (
    id TEXT PRIMARY KEY,
    network TEXT NOT NULL,
    account TEXT NOT NULL,
    calls TEXT NOT NULL,
    deadline INTEGER NOT NULL,
    nonce TEXT NOT NULL,
    digest TEXT NOT NULL,
    pk TEXT NOT NULL,
    sig TEXT NOT NULL,
    status TEXT NOT NULL,
    proof TEXT,
    prove_seconds REAL,
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS zk_proof_jobs_digest ON zk_proof_jobs(digest);
  CREATE INDEX IF NOT EXISTS zk_proof_jobs_created ON zk_proof_jobs(created_at);`);
  return d;
}

type Row = {
  id: string;
  network: string;
  account: string;
  calls: string;
  deadline: number;
  nonce: string;
  digest: string;
  pk: string;
  sig: string;
  status: string;
  proof: string | null;
  prove_seconds: number | null;
  error: string | null;
  created_at: string;
  updated_at: string;
};

const toJob = (r: Row): ZkJob => ({
  id: r.id,
  network: r.network as NetworkName,
  account: r.account as Address,
  calls: JSON.parse(r.calls) as ZkCall[],
  deadline: r.deadline,
  nonce: r.nonce,
  digest: r.digest as Hex,
  status: r.status as ZkJobStatus,
  proof: (r.proof as Hex) ?? null,
  proveSeconds: r.prove_seconds,
  error: r.error,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

function row(id: string): Row | undefined {
  return db().prepare("SELECT * FROM zk_proof_jobs WHERE id = ?").get(id) as Row | undefined;
}

function setStatus(id: string, status: ZkJobStatus, extra: { proof?: Hex; proveSeconds?: number | null; error?: string } = {}) {
  db()
    .prepare("UPDATE zk_proof_jobs SET status = ?, proof = COALESCE(?, proof), prove_seconds = COALESCE(?, prove_seconds), error = ?, updated_at = ? WHERE id = ?")
    .run(status, extra.proof ?? null, extra.proveSeconds ?? null, extra.error ?? null, new Date().toISOString(), id);
}

export function proverConfigured() {
  return !!process.env.ZK_PROVER_GITHUB_TOKEN?.trim();
}

const repo = () => process.env.ZK_PROVER_REPO?.trim() || "pronest4424/latch";
const ref = () => process.env.ZK_PROVER_REF?.trim() || "main";

async function github(path: string, init: RequestInit = {}) {
  const token = process.env.ZK_PROVER_GITHUB_TOKEN?.trim();
  if (!token) throw new ZkProofError("Proving from the console is not switched on on this server yet.", 503);
  return fetch(`https://api.github.com/repos/${repo()}${path}`, {
    ...init,
    headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}`, "x-github-api-version": "2022-11-28", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(20_000),
  });
}

function parseCalls(raw: unknown): ZkCall[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_CALLS) throw new ZkProofError(`Give 1 to ${MAX_CALLS} calls.`);
  return raw.map((c, i) => {
    const x = c as { target?: unknown; value?: unknown; data?: unknown };
    if (typeof x.target !== "string" || !isAddress(x.target)) throw new ZkProofError(`Call ${i + 1}: target is not an address.`);
    const value = typeof x.value === "string" || typeof x.value === "number" ? String(x.value) : "";
    if (!/^\d{1,78}$/.test(value)) throw new ZkProofError(`Call ${i + 1}: value must be a whole number of wei.`);
    const data = typeof x.data === "string" ? x.data : "0x";
    if (!isHex(data) || data.length % 2 !== 0 || (data.length - 2) / 2 > MAX_DATA_BYTES) throw new ZkProofError(`Call ${i + 1}: data must be hex, at most ${MAX_DATA_BYTES} bytes.`);
    return { target: getAddress(x.target), value, data: data.toLowerCase() as Hex };
  });
}

/** Checks the request against the chain, stores the job and starts the GitHub workflow. Idempotent per digest. */
export async function createJob(input: { network?: unknown; account?: unknown; calls?: unknown; deadline?: unknown; signature?: unknown }): Promise<ZkJob> {
  const network: NetworkName = input.network === "testnet" ? "testnet" : "mainnet";
  if (!deployments()[network]?.contracts.LatchZKAccountFactory) throw new ZkProofError(`ZK accounts are not deployed on ${network}.`);
  if (typeof input.account !== "string" || !isAddress(input.account)) throw new ZkProofError("account is not an address.");
  const account = getAddress(input.account);
  const calls = parseCalls(input.calls);
  const deadline = Number(input.deadline);
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isInteger(deadline) || deadline < now + MIN_LEAD_S || deadline > now + MAX_LEAD_S)
    throw new ZkProofError("The deadline must be between 2 hours and 30 days from now: proving takes about 40 minutes.");
  const sig = input.signature;
  if (typeof sig !== "string" || !isHex(sig) || (sig.length - 2) / 2 !== 2420) throw new ZkProofError("signature must be a 2,420-byte ML-DSA-44 signature.");

  const c = clientFor(network);
  const code = await c.getCode({ address: account });
  const kind = (await c.readContract({ address: account, abi: zkAccountAbi, functionName: "latchKind" }).catch(() => null)) as Hex | null;
  if (kind !== KIND_ZK || !isOfficialLatchProxy(network, code, kind)) throw new ZkProofError("That address is not a Latch ZK account on this network.");
  const [enabled, nonce, digest, pk] = await Promise.all([
    c.readContract({ address: account, abi: zkAccountAbi, functionName: "proofsEnabled" }) as Promise<boolean>,
    c.readContract({ address: account, abi: zkAccountAbi, functionName: "nonce" }) as Promise<bigint>,
    c.readContract({
      address: account,
      abi: zkAccountAbi,
      functionName: "executeDigest",
      args: [calls.map((x) => ({ target: x.target, value: BigInt(x.value), data: x.data })), BigInt(deadline)],
    }) as Promise<Hex>,
    c.readContract({ address: account, abi: zkAccountAbi, functionName: "publicKey" }) as Promise<Hex>,
  ]);
  if (!enabled) throw new ZkProofError("Proofs are off for this account. Turn them on first (ZK proofs tab).");
  if (!verifyDigest("ml-dsa-44", digest, sig, pk)) throw new ZkProofError("The signature does not verify for this account's key and this operation at its current nonce.");

  const d = db();
  const existing = d.prepare("SELECT * FROM zk_proof_jobs WHERE digest = ? AND status != 'failed' ORDER BY created_at DESC LIMIT 1").get(digest) as Row | undefined;
  if (existing) return toJob(existing);

  const busy = (d.prepare("SELECT COUNT(*) AS n FROM zk_proof_jobs WHERE status IN ('queued','proving')").get() as { n: number }).n;
  if (busy >= Number(process.env.ZK_PROVER_MAX_PENDING ?? 3)) throw new ZkProofError("The prover is busy with other proofs. Try again in an hour.", 429);
  const today = new Date().toISOString().slice(0, 10);
  const used = (d.prepare("SELECT COUNT(*) AS n FROM zk_proof_jobs WHERE created_at >= ?").get(today) as { n: number }).n;
  if (used >= Number(process.env.ZK_PROVER_DAILY_LIMIT ?? 10)) throw new ZkProofError("Today's proving budget is used up. Try again tomorrow (UTC).", 429);
  if (!proverConfigured()) throw new ZkProofError("Proving from the console is not switched on on this server yet.", 503);

  const id = randomBytes(12).toString("base64url");
  const at = new Date().toISOString();
  d.prepare(
    "INSERT INTO zk_proof_jobs (id, network, account, calls, deadline, nonce, digest, pk, sig, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)",
  ).run(id, network, account, JSON.stringify(calls), deadline, nonce.toString(), digest, pk, sig.toLowerCase(), at, at);

  const res = await github(`/actions/workflows/${WORKFLOW}/dispatches`, { method: "POST", body: JSON.stringify({ ref: ref(), inputs: { job_id: id } }) });
  if (res.status !== 204) {
    const msg = `GitHub refused to start the prover (${res.status}).`;
    setStatus(id, "failed", { error: msg });
    throw new ZkProofError(msg, 502);
  }
  logActivity("zk-proof", `Proof requested for ${account} (${network}), nonce ${nonce}`, id);
  return toJob(row(id)!);
}

/** The workflow's view of the job: what it has to prove. Marks the job as proving. */
export function jobInput(id: string): { pk: Hex; digest: Hex; sig: Hex } | null {
  const r = row(id);
  if (!r || (r.status !== "queued" && r.status !== "proving")) return null;
  if (r.status === "queued") setStatus(id, "proving");
  return { pk: r.pk as Hex, digest: r.digest as Hex, sig: r.sig as Hex };
}

/** A proof posted by the workflow. Accepted only if the account's proof verifier accepts it on-chain right now. */
export async function submitProof(id: string, body: { proof?: unknown; vkey?: unknown; proveSeconds?: unknown }): Promise<ZkJob> {
  const r = row(id);
  if (!r) throw new ZkProofError("No such job.", 404);
  if (r.status === "ready") return toJob(r);
  if (r.status === "failed") throw new ZkProofError("This job has already failed.", 409);
  const proof = body.proof;
  if (typeof proof !== "string" || !isHex(proof) || (proof.length - 2) / 2 !== 356) throw new ZkProofError("proof must be 356 bytes of hex.");
  const network = r.network as NetworkName;
  const c = clientFor(network);
  const account = r.account as Address;
  const [verifier, keyHash] = await Promise.all([
    c.readContract({ address: account, abi: zkAccountAbi, functionName: "proofVerifier" }) as Promise<Address>,
    c.readContract({ address: account, abi: zkAccountAbi, functionName: "keyHash" }) as Promise<Hex>,
  ]);
  if (typeof body.vkey === "string") {
    const vkey = (await c.readContract({ address: verifier, abi: proofVerifierAbi, functionName: "PROGRAM_VKEY" })) as Hex;
    if (body.vkey.toLowerCase() !== vkey.toLowerCase()) throw new ZkProofError(`Proof is for vkey ${body.vkey}, the verifier wants ${vkey}.`);
  }
  const ok = (await c.readContract({ address: verifier, abi: proofVerifierAbi, functionName: "verifyProof", args: [keyHash, r.digest as Hex, proof as Hex] })) as boolean;
  if (!ok) throw new ZkProofError("The account's proof verifier rejects this proof.", 422);
  const secs = typeof body.proveSeconds === "number" && Number.isFinite(body.proveSeconds) ? body.proveSeconds : null;
  setStatus(id, "ready", { proof: proof.toLowerCase() as Hex, proveSeconds: secs });
  logActivity("zk-proof", `Proof ready for ${account} (${network}), nonce ${r.nonce}`, id);
  return toJob(row(id)!);
}

/** Public status. A job that is still pending after a while is checked against its GitHub run. */
export async function getJob(id: string): Promise<ZkJob | null> {
  const r = row(id);
  if (!r) return null;
  if ((r.status === "queued" || r.status === "proving") && Date.now() - Date.parse(r.created_at) > 10 * 60_000) {
    const failed = await runFailed(id).catch(() => null);
    if (failed) setStatus(id, "failed", { error: failed });
    else if (Date.now() - Date.parse(r.created_at) > RUN_TIMEOUT_MS) setStatus(id, "failed", { error: "No proof after 3 hours." });
  }
  return toJob(row(id)!);
}

/** The failure reason when this job's workflow run finished without posting a proof, else null. */
async function runFailed(id: string): Promise<string | null> {
  if (!proverConfigured()) return null;
  const res = await github(`/actions/workflows/${WORKFLOW}/runs?event=workflow_dispatch&per_page=30`);
  if (!res.ok) return null;
  const j = (await res.json()) as { workflow_runs?: { display_title?: string; status?: string; conclusion?: string | null }[] };
  const run = j.workflow_runs?.find((x) => x.display_title?.endsWith(id));
  if (!run || run.status !== "completed") return null;
  const r = row(id);
  if (r?.status === "ready") return null;
  return run.conclusion === "success" ? "The prover finished without posting a proof." : `The prover run ended: ${run.conclusion ?? "unknown"}.`;
}
