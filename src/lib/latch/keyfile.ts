// latchkey/v1 keyfiles, identical in the browser and the CLI: the seed only, encrypted with
// scrypt (N=2^17, r=8, p=1) + AES-256-GCM, with the scheme and public key bound as AAD.
import { scryptAsync } from "@noble/hashes/scrypt.js";
import { bytesToHex, hexToBytes, type Hex } from "viem";
import { keygen, SCHEMES, type Scheme } from "./pq";

export type Keyfile = {
  format: "latchkey/v1";
  scheme: Scheme;
  label?: string;
  publicKey: Hex;
  keyId: Hex;
  createdAt: string;
  secret: {
    kdf: "scrypt";
    N: number;
    r: number;
    p: number;
    salt: Hex;
    cipher: "aes-256-gcm";
    iv: Hex;
    ciphertext: Hex; // ciphertext || 16-byte tag is split: tag below
    tag: Hex;
  };
};

const N = 131072;
const R = 8;
const P = 1;

export const MIN_PASSWORD = 12;

const subtle = () => globalThis.crypto.subtle;
const rand = (n: number) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const aad = (scheme: Scheme, pk: Hex) => new TextEncoder().encode(`${scheme}:${pk.toLowerCase()}`);

async function aesKey(password: string, salt: Uint8Array, n: number, r: number, p: number) {
  const raw = await scryptAsync(new TextEncoder().encode(password.normalize("NFKC")), salt, { N: n, r, p, dkLen: 32, maxmem: 256 * 1024 * 1024 });
  return subtle().importKey("raw", raw as BufferSource, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export function randomSeed(scheme: Scheme) {
  return rand(SCHEMES[scheme].seedBytes);
}

export async function createKeyfile(scheme: Scheme, password: string, opts: { seed?: Uint8Array; label?: string } = {}): Promise<Keyfile> {
  if (password.length < MIN_PASSWORD) throw new Error(`Use a password of at least ${MIN_PASSWORD} characters.`);
  const seed = opts.seed ?? randomSeed(scheme);
  const { publicKey, keyId } = keygen(scheme, seed);
  const pk = bytesToHex(publicKey);
  const salt = rand(16);
  const iv = rand(12);
  const key = await aesKey(password, salt, N, R, P);
  const sealed = new Uint8Array(
    await subtle().encrypt({ name: "AES-GCM", iv: iv as BufferSource, additionalData: aad(scheme, pk) as BufferSource }, key, seed as BufferSource),
  );
  return {
    format: "latchkey/v1",
    scheme,
    ...(opts.label ? { label: opts.label } : {}),
    publicKey: pk,
    keyId,
    createdAt: new Date().toISOString(),
    secret: {
      kdf: "scrypt",
      N,
      r: R,
      p: P,
      salt: bytesToHex(salt),
      cipher: "aes-256-gcm",
      iv: bytesToHex(iv),
      ciphertext: bytesToHex(sealed.slice(0, -16)),
      tag: bytesToHex(sealed.slice(-16)),
    },
  };
}

export async function unlockKeyfile(kf: Keyfile, password: string) {
  if (kf.format !== "latchkey/v1") throw new Error("Not a latchkey/v1 file.");
  if (!SCHEMES[kf.scheme]) throw new Error(`Unknown scheme ${kf.scheme}`);
  const s = kf.secret;
  const key = await aesKey(password, hexToBytes(s.salt), s.N, s.r, s.p);
  const sealed = new Uint8Array([...hexToBytes(s.ciphertext), ...hexToBytes(s.tag)]);
  let seed: Uint8Array;
  try {
    seed = new Uint8Array(
      await subtle().decrypt(
        { name: "AES-GCM", iv: hexToBytes(s.iv) as BufferSource, additionalData: aad(kf.scheme, kf.publicKey) as BufferSource },
        key,
        sealed as BufferSource,
      ),
    );
  } catch {
    throw new Error("Wrong password, or the keyfile was changed.");
  }
  const k = keygen(kf.scheme, seed);
  seed.fill(0);
  if (bytesToHex(k.publicKey) !== kf.publicKey.toLowerCase()) throw new Error("Keyfile public key does not match its seed.");
  return k;
}

export function parseKeyfile(text: string): Keyfile {
  const kf = JSON.parse(text) as Keyfile;
  if (kf?.format !== "latchkey/v1" || !kf.publicKey || !kf.secret?.ciphertext) throw new Error("Not a latchkey/v1 keyfile.");
  if (!SCHEMES[kf.scheme]) throw new Error(`Unknown scheme ${kf.scheme}`);
  return kf;
}
