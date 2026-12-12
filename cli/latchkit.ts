#!/usr/bin/env node
// latchkit: offline post-quantum keys and signatures for Latch accounts and controllers.
// Everything except `inspect` and `read` works without a network connection.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { getAddress, isHex, toHex, type Address, type Hex } from "viem";
import {
  ACTION,
  accountDigest,
  breakGlassDigest,
  controllerDigest,
  erc1271Digest,
  fingerprint,
  opId,
  safeGuardDigest,
  safeGuardSuffix,
  safeTxHash,
  type Call,
} from "../src/lib/latch/digest";
import { SCHEMES, keyId, signDigest, verifyDigest, type Scheme } from "../src/lib/latch/pq";
import {
  encodeAccountExecute,
  encodeBreakGlassPause,
  encodeControllerQueue,
  encodeControllerCancel,
  encodeHybridExecute,
  encodeSetColdKey,
} from "../src/lib/latch/abi";
import { createKeyfile, unlockKeyfile, type Keyfile } from "./keyfile";

const VERSION = "1.0.0";

type Flags = Record<string, string | boolean>;

function parse(argv: string[]) {
  const pos: string[] = [];
  const flags: Flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=", 2);
      if (v !== undefined) flags[k] = v;
      else if (argv[i + 1] && !argv[i + 1].startsWith("--")) flags[k] = argv[++i];
      else flags[k] = true;
    } else pos.push(a);
  }
  return { pos, flags };
}

const str = (f: Flags, k: string, fallback?: string) => {
  const v = f[k];
  if (typeof v === "string") return v;
  if (fallback !== undefined) return fallback;
  throw new Error(`Missing --${k}`);
};

function hexArg(v: string, what: string): Hex {
  if (existsSync(v)) v = readFileSync(v, "utf8").trim();
  if (!isHex(v)) throw new Error(`${what} must be 0x-hex (or a file containing it)`);
  return v as Hex;
}

/** A public key as hex, a file holding hex, or a keyfile (its public key; must be ML-DSA-44). Empty "0x" is allowed. */
function pubkeyArg(v: string): Hex {
  if (v === "0x") return "0x";
  if (existsSync(v) && v.endsWith(".json")) {
    const kf = JSON.parse(readFileSync(v, "utf8")) as Keyfile;
    if (kf.scheme !== "ml-dsa-44") throw new Error("the cold key must be an ML-DSA-44 keyfile");
    return kf.publicKey as Hex;
  }
  return hexArg(v, "pubkey");
}

function deadlineArg(v: string): bigint {
  const m = /^\+(\d+)([smhd])$/.exec(v);
  if (m) return BigInt(Math.floor(Date.now() / 1000) + Number(m[1]) * { s: 1, m: 60, h: 3600, d: 86400 }[m[2] as "s"]);
  return BigInt(v);
}

function readCalls(path: string): Call[] {
  const raw = JSON.parse(readFileSync(path, "utf8")) as { target: string; value?: string | number; data?: string }[];
  return raw.map((c) => ({ target: getAddress(c.target), value: BigInt(c.value ?? 0), data: (c.data ?? "0x") as Hex }));
}

async function password(prompt: string): Promise<string> {
  if (process.env.LATCHKIT_PASSWORD) return process.env.LATCHKIT_PASSWORD;
  if (!process.stdin.isTTY) {
    // Piped: read the first line of stdin.
    const chunks: Buffer[] = [];
    for await (const c of process.stdin) chunks.push(c as Buffer);
    return Buffer.concat(chunks).toString("utf8").split(/\r?\n/)[0];
  }
  let muted = false;
  const out = new Writable({
    write(chunk, _enc, cb) {
      if (!muted) process.stderr.write(chunk);
      cb();
    },
  });
  const rl = createInterface({ input: process.stdin, output: out, terminal: true });
  process.stderr.write(prompt);
  muted = true;
  const answer = await new Promise<string>((res) => rl.question("", res));
  rl.close();
  process.stderr.write("\n");
  return answer;
}

async function confirm(q: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  const a = await new Promise<string>((res) => rl.question(q, res));
  rl.close();
  return /^y(es)?$/i.test(a.trim());
}

function printDigest(digest: Hex, extra: Record<string, string> = {}) {
  for (const [k, v] of Object.entries(extra)) console.log(`${k.padEnd(12)} ${v}`);
  console.log(`${"digest".padEnd(12)} ${digest}`);
  console.log(`${"fingerprint".padEnd(12)} ${fingerprint(digest)}`);
}

const HELP = `latchkit ${VERSION}: post-quantum keys and signatures for Latch on Robinhood Chain

Keys
  keygen --scheme ml-dsa-44|slh-dsa-sha2-128s --out <file>   new encrypted keyfile (asks for a password)
  show <keyfile>                                             scheme, key id, public key

Digests (what you sign)
  digest account    --chain <id> --account <addr> --nonce <n> --deadline <unix|+1h> --calls <calls.json>
  digest controller --chain <id> --controller <addr> --nonce <n> --action queue|cancel
                    (--op <opId> | --target <addr> --value <wei> --data <hex> --salt <bytes32>)
  digest erc1271    --chain <id> --account <addr> --hash <bytes32>
  digest break-glass --chain <id> --controller <addr> --nonce <breakGlassNonce> --target <addr>
                    (LatchControllerV2; sign it with the cold keyfile)
  digest safe-guard --chain <id> --guard <addr> --safe <addr> --safe-nonce <n> --executor <addr>
                    (--safe-tx-hash <bytes32> | --to <addr> --value <wei> --data <hex> [--operation 0|1])
  fingerprint <digest>                                       the ten words to compare on two screens

Sign and check
  sign <keyfile> <digest> [--out sig.hex] [--yes]            signs after you confirm the ten words
  verify --scheme <s> --pubkey <hex|file|keyfile> --digest <hex> --sig <hex|file>

Calldata to relay (send with any wallet; it only pays gas)
  calldata account    --calls <calls.json> --deadline <unix> --sig <hex|file>
  calldata hybrid     --calls <calls.json> --deadline <unix> --sig <hex|file> --slh-sig <hex|file>
  calldata queue      --target <addr> --value <wei> --data <hex> --salt <bytes32> --sig <hex|file>
  calldata cancel     --op <opId> --sig <hex|file>
  calldata set-cold-key --pubkey <hex|file|keyfile>        data for the queued LatchControllerV2 self op
  calldata break-glass  --target <addr> --sig <hex|file>   LatchControllerV2.breakGlassPause
  calldata safe-cosig   --sig <hex|file>                   block to append to the Safe owners' signatures

Chain (read-only)
  inspect <address> [--network mainnet|testnet]              who can change this contract, and with which keys

Password: prompted, or LATCHKIT_PASSWORD, or the first line of stdin.
calls.json: [{"target":"0x…","value":"0","data":"0x…"}]`;

async function main() {
  const { pos, flags } = parse(process.argv.slice(2));
  const cmd = pos[0];
  switch (cmd) {
    case undefined:
    case "help":
    case "--help":
      console.log(HELP);
      return;
    case "version":
      console.log(VERSION);
      return;

    case "keygen": {
      const scheme = str(flags, "scheme", "ml-dsa-44") as Scheme;
      if (!SCHEMES[scheme]) throw new Error(`Unknown scheme ${scheme}`);
      const out = str(flags, "out", `${scheme}.latchkey.json`);
      if (existsSync(out) && !flags.force) throw new Error(`${out} exists (use --force to overwrite)`);
      const pw = await password("New keyfile password (12+ chars): ");
      if (!process.env.LATCHKIT_PASSWORD && process.stdin.isTTY) {
        const again = await password("Repeat password: ");
        if (again !== pw) throw new Error("Passwords differ.");
      }
      const kf = await createKeyfile(scheme, pw);
      writeFileSync(out, JSON.stringify(kf, null, 2) + "\n", { mode: 0o600 });
      console.log(`wrote ${out}`);
      console.log(`scheme   ${SCHEMES[scheme].label} (${SCHEMES[scheme].standard})`);
      console.log(`keyId    ${kf.keyId}`);
      console.log("Back this file up with its password. Losing either loses the key.");
      return;
    }

    case "show": {
      const kf = JSON.parse(readFileSync(pos[1], "utf8")) as Keyfile;
      console.log(JSON.stringify({ scheme: kf.scheme, keyId: kf.keyId, publicKeyBytes: (kf.publicKey.length - 2) / 2, publicKey: kf.publicKey, createdAt: kf.createdAt }, null, 2));
      return;
    }

    case "digest": {
      const kind = pos[1];
      const chainId = BigInt(str(flags, "chain"));
      if (kind === "account") {
        const account = getAddress(str(flags, "account"));
        const d = accountDigest({
          chainId,
          account,
          nonce: BigInt(str(flags, "nonce")),
          deadline: deadlineArg(str(flags, "deadline")),
          calls: readCalls(str(flags, "calls")),
        });
        printDigest(d, { deadline: deadlineArg(str(flags, "deadline")).toString() });
      } else if (kind === "controller") {
        const action = str(flags, "action") === "cancel" ? ACTION.CANCEL : ACTION.QUEUE;
        const id =
          typeof flags.op === "string"
            ? (flags.op as Hex)
            : opId({
                target: getAddress(str(flags, "target")),
                value: BigInt(str(flags, "value", "0")),
                data: hexArg(str(flags, "data", "0x"), "data"),
                salt: hexArg(str(flags, "salt"), "salt"),
              });
        const d = controllerDigest({ chainId, controller: getAddress(str(flags, "controller")), nonce: BigInt(str(flags, "nonce")), action, opId: id });
        printDigest(d, { opId: id, action: action === 1 ? "queue" : "cancel" });
      } else if (kind === "erc1271") {
        printDigest(erc1271Digest({ chainId, account: getAddress(str(flags, "account")), hash: hexArg(str(flags, "hash"), "hash") }));
      } else if (kind === "break-glass") {
        const d = breakGlassDigest({
          chainId,
          controller: getAddress(str(flags, "controller")),
          nonce: BigInt(str(flags, "nonce")),
          target: getAddress(str(flags, "target")),
        });
        printDigest(d, { action: "break-glass pause", target: getAddress(str(flags, "target")) });
      } else if (kind === "safe-guard") {
        const safe = getAddress(str(flags, "safe"));
        const safeNonce = BigInt(str(flags, "safe-nonce"));
        const txHash =
          typeof flags["safe-tx-hash"] === "string"
            ? hexArg(str(flags, "safe-tx-hash"), "safe-tx-hash")
            : safeTxHash({
                chainId,
                safe,
                tx: {
                  to: getAddress(str(flags, "to")),
                  value: BigInt(str(flags, "value", "0")),
                  data: hexArg(str(flags, "data", "0x"), "data"),
                  operation: str(flags, "operation", "0") === "1" ? 1 : 0,
                  nonce: safeNonce,
                },
              });
        const d = safeGuardDigest({
          chainId,
          guard: getAddress(str(flags, "guard")),
          safe,
          safeNonce,
          safeTxHash: txHash,
          executor: getAddress(str(flags, "executor")),
        });
        printDigest(d, { safeTxHash: txHash, executor: getAddress(str(flags, "executor")) });
      } else throw new Error("digest account|controller|erc1271|break-glass|safe-guard");
      return;
    }

    case "fingerprint":
      console.log(fingerprint(hexArg(pos[1], "digest")));
      return;

    case "sign": {
      const kf = JSON.parse(readFileSync(pos[1], "utf8")) as Keyfile;
      const digest = hexArg(pos[2], "digest");
      console.error(`Signing with ${SCHEMES[kf.scheme].label} key ${kf.keyId.slice(0, 18)}…`);
      console.error(`fingerprint  ${fingerprint(digest)}`);
      if (!flags.yes && !(await confirm("Do these ten words match the other screen? [y/N] "))) throw new Error("Not signed.");
      const pw = await password("Keyfile password: ");
      const { secretKey } = await unlockKeyfile(kf, pw);
      const sig = signDigest(kf.scheme, digest, secretKey);
      secretKey.fill(0);
      if (typeof flags.out === "string") {
        writeFileSync(flags.out, sig + "\n");
        console.error(`wrote ${flags.out} (${(sig.length - 2) / 2} bytes)`);
      } else console.log(sig);
      return;
    }

    case "verify": {
      let pk = str(flags, "pubkey");
      let scheme = flags.scheme as Scheme | undefined;
      if (existsSync(pk) && pk.endsWith(".json")) {
        const kf = JSON.parse(readFileSync(pk, "utf8")) as Keyfile;
        pk = kf.publicKey;
        scheme = kf.scheme;
      }
      if (!scheme) throw new Error("Missing --scheme");
      const ok = verifyDigest(scheme, hexArg(str(flags, "digest"), "digest"), hexArg(str(flags, "sig"), "sig"), hexArg(pk, "pubkey"));
      console.log(ok ? `valid   ${SCHEMES[scheme].label} key ${keyId(hexArg(pk, "pubkey")).slice(0, 18)}…` : "INVALID");
      process.exitCode = ok ? 0 : 2;
      return;
    }

    case "calldata": {
      const kind = pos[1];
      if (kind === "account" || kind === "hybrid") {
        const calls = readCalls(str(flags, "calls"));
        const deadline = BigInt(str(flags, "deadline"));
        const sig = hexArg(str(flags, "sig"), "sig");
        console.log(
          kind === "account"
            ? encodeAccountExecute(calls, deadline, sig)
            : encodeHybridExecute(calls, deadline, sig, hexArg(str(flags, "slh-sig"), "slh-sig")),
        );
      } else if (kind === "queue") {
        console.log(
          encodeControllerQueue(
            getAddress(str(flags, "target")) as Address,
            BigInt(str(flags, "value", "0")),
            hexArg(str(flags, "data", "0x"), "data"),
            hexArg(str(flags, "salt"), "salt"),
            hexArg(str(flags, "sig"), "sig"),
          ),
        );
      } else if (kind === "cancel") {
        console.log(encodeControllerCancel(hexArg(str(flags, "op"), "op"), hexArg(str(flags, "sig"), "sig")));
      } else if (kind === "set-cold-key") {
        console.log(encodeSetColdKey(pubkeyArg(str(flags, "pubkey"))));
      } else if (kind === "break-glass") {
        console.log(encodeBreakGlassPause(getAddress(str(flags, "target")) as Address, hexArg(str(flags, "sig"), "sig")));
      } else if (kind === "safe-cosig") {
        console.log(safeGuardSuffix(hexArg(str(flags, "sig"), "sig")));
      } else throw new Error("calldata account|hybrid|queue|cancel|set-cold-key|break-glass|safe-cosig");
      return;
    }

    case "inspect": {
      const { inspect } = await import("../src/lib/inspect/inspect");
      const net = str(flags, "network", "mainnet") as "mainnet" | "testnet";
      const r = await inspect(net, pos[1]);
      if (flags.json) {
        console.log(JSON.stringify(r, null, 2));
        return;
      }
      console.log(`${r.target} on ${net} (block ${r.block})`);
      console.log(r.summary);
      console.log(`exposure score ${r.score}/100`);
      for (const e of r.edges) {
        const n = r.nodes.find((x) => x.address === e.from);
        console.log(`  ${e.from}  ${n?.label ?? ""}  [${n?.exposure}]  -> ${e.power}`);
      }
      for (const f of r.findings) console.log(`  ${f.level.padEnd(8)} ${f.title}`);
      return;
    }

    case "random-salt":
      console.log(toHex(crypto.getRandomValues(new Uint8Array(32))));
      return;

    default:
      throw new Error(`Unknown command ${cmd}. Run latchkit help.`);
  }
}

main().catch((e: Error) => {
  console.error(`latchkit: ${e.message}`);
  process.exit(1);
});
