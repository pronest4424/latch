import "server-only";
// Wallet sign-in (EIP-4361 / SIWE) and a signed session cookie. The session only names a wallet address; it grants
// nothing over Latch accounts or keys. Cookies are HMAC-SHA256 signed with SESSION_SECRET.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createPublicClient, getAddress, http, type Address, type Hex } from "viem";
import { generateSiweNonce, parseSiweMessage, verifySiweMessage } from "viem/siwe";
import { CHAINS, rpcUrl, type NetworkName } from "@/lib/latch/chains";

const NONCE_COOKIE = "latch_siwe";
const SESSION_COOKIE = "latch_session";
const NONCE_TTL = 10 * 60_000;
const SESSION_TTL = 7 * 24 * 3600_000;

const g = globalThis as unknown as { __latchSessionSecret?: Buffer };

function secret(): Buffer {
  const env = process.env.SESSION_SECRET;
  if (env && env.length >= 32) return Buffer.from(env);
  if (!g.__latchSessionSecret) {
    // Without a configured secret, sign-ins last until the server restarts.
    if (env) console.warn("SESSION_SECRET is shorter than 32 characters; using a random per-process secret instead.");
    else console.warn("SESSION_SECRET is not set; using a random per-process secret (sign-ins end on restart).");
    g.__latchSessionSecret = randomBytes(32);
  }
  return g.__latchSessionSecret;
}

const b64 = (s: string) => Buffer.from(s).toString("base64url");
const mac = (data: string) => createHmac("sha256", secret()).update(data).digest("base64url");

/** `payload.mac`, both base64url. */
export function seal(payload: object): string {
  const p = b64(JSON.stringify(payload));
  return `${p}.${mac(p)}`;
}

export function unseal<T>(token: string | undefined | null): T | null {
  if (!token) return null;
  const [p, m] = token.split(".");
  if (!p || !m) return null;
  const want = Buffer.from(mac(p));
  const got = Buffer.from(m);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    return JSON.parse(Buffer.from(p, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}

export function readCookie(req: Request, name: string): string | null {
  const raw = req.headers.get("cookie");
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

function cookie(req: Request, name: string, value: string, maxAgeMs: number) {
  const secure = process.env.NODE_ENV === "production" || new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";
  return [`${name}=${encodeURIComponent(value)}`, "Path=/", `Max-Age=${Math.floor(maxAgeMs / 1000)}`, "HttpOnly", "SameSite=Lax", secure ? "Secure" : ""].filter(Boolean).join("; ");
}

/** The host the browser used, which the SIWE message must name. */
export function requestHost(req: Request) {
  return req.headers.get("x-forwarded-host")?.split(",")[0].trim() || req.headers.get("host") || new URL(req.url).host;
}

/** Hosts a sign-in message may name: the one the request arrived on, the public site (NEXT_PUBLIC_APP_URL; the API may
 * sit behind a proxy on another host) and any in SITE_HOSTS (comma-separated, for extra domains). */
export function siteHosts(req: Request): Set<string> {
  const hosts = new Set([requestHost(req)]);
  for (const u of [process.env.NEXT_PUBLIC_APP_URL, ...(process.env.SITE_HOSTS ?? "").split(",")]) {
    const v = u?.trim();
    if (!v) continue;
    try {
      hosts.add(new URL(v.includes("://") ? v : `https://${v}`).host);
    } catch {}
  }
  return hosts;
}

// ---------- sign-in ----------

export function issueNonce(req: Request): { nonce: string; setCookie: string } {
  const nonce = generateSiweNonce();
  return { nonce, setCookie: cookie(req, NONCE_COOKIE, seal({ nonce, exp: Date.now() + NONCE_TTL }), NONCE_TTL) };
}

export type SignInResult = { ok: true; wallet: Address; setCookie: string[] } | { ok: false; error: string };

export async function verifySignIn(req: Request, message: string, signature: Hex): Promise<SignInResult> {
  const pending = unseal<{ nonce: string; exp: number }>(readCookie(req, NONCE_COOKIE));
  if (!pending || pending.exp < Date.now()) return { ok: false, error: "The sign-in request expired. Start again." };
  const m = parseSiweMessage(message);
  if (!m.address || !m.nonce || !m.domain || !m.chainId) return { ok: false, error: "That is not a complete sign-in message." };
  if (m.nonce !== pending.nonce) return { ok: false, error: "The sign-in message does not match this request. Start again." };
  const host = m.domain;
  if (!siteHosts(req).has(host)) return { ok: false, error: `The message is for ${m.domain}, but this site is ${requestHost(req)}.` };
  const network: NetworkName | null = m.chainId === CHAINS.mainnet.id ? "mainnet" : m.chainId === CHAINS.testnet.id ? "testnet" : null;
  if (!network) return { ok: false, error: "Sign in on Robinhood Chain mainnet or testnet." };
  if (m.issuedAt && Math.abs(Date.now() - m.issuedAt.getTime()) > NONCE_TTL) return { ok: false, error: "The sign-in message is too old. Start again." };
  // A public client also covers smart-contract wallets (ERC-1271 / ERC-6492).
  const client = createPublicClient({ chain: CHAINS[network], transport: http(rpcUrl(network), { timeout: 10_000 }) });
  const valid = await verifySiweMessage(client, { message, signature, domain: host, nonce: pending.nonce }).catch(() => false);
  if (!valid) return { ok: false, error: "The signature does not match the wallet in the message." };
  const wallet = getAddress(m.address);
  return {
    ok: true,
    wallet,
    setCookie: [cookie(req, SESSION_COOKIE, seal({ w: wallet, exp: Date.now() + SESSION_TTL }), SESSION_TTL), cookie(req, NONCE_COOKIE, "", 0)],
  };
}

export function getSession(req: Request): { wallet: Address } | null {
  const s = unseal<{ w: string; exp: number }>(readCookie(req, SESSION_COOKIE));
  if (!s || s.exp < Date.now()) return null;
  try {
    return { wallet: getAddress(s.w) };
  } catch {
    return null;
  }
}

export function clearSession(req: Request): string {
  return cookie(req, SESSION_COOKIE, "", 0);
}
