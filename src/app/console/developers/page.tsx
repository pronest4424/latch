import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Metadata } from "next";
import Link from "next/link";
import { PageTitle } from "@/components/console-shell";
import { Copy, Panel } from "@/components/ui";

export const metadata: Metadata = { title: "Developers" };

/** The CLI's own help text, read from cli/latchkit.ts so this page never drifts from the tool. */
function cliHelp(): string | null {
  try {
    const src = readFileSync(resolve(process.cwd(), "cli/latchkit.ts"), "utf8");
    const help = src.match(/const HELP = `([\s\S]*?)`;/)?.[1];
    const version = src.match(/const VERSION = "([^"]+)"/)?.[1] ?? "";
    return help ? help.replace("${VERSION}", version) : null;
  } catch {
    return null;
  }
}

const SDK: { file: string; doc: string; fns: [string, string][]; example: string }[] = [
  {
    file: "src/lib/latch/digest.ts",
    doc: "/docs/digests-and-fingerprints",
    fns: [
      ["accountDigest({ chainId, account, nonce, deadline, calls })", "Digest a smart account signs for a batch of calls"],
      ["controllerDigest({ chainId, controller, nonce, action, opId })", "Digest to queue (1) or cancel (2) a timelocked op"],
      ["opId({ target, value, data, salt })", "Id of a controller operation"],
      ["erc1271Digest({ chainId, account, hash })", "What an account signs for ERC-1271"],
      ["callsHash(calls)", "keccak256 of the ABI-encoded call list"],
      ["fingerprint(digest)", "Ten BIP-39 words to compare on two screens"],
      ["CONTEXT, TAG_ACCOUNT, TAG_CONTROLLER, TAG_1271", "Context string latch/v1 and domain tags"],
    ],
    example: `import { accountDigest, fingerprint } from "@/lib/latch/digest";

const digest = accountDigest({
  chainId: 46630,
  account: "0x…",
  nonce: 0n,
  deadline: BigInt(Math.floor(Date.now() / 1000) + 3600),
  calls: [{ target: "0x…", value: 0n, data: "0x" }],
});
console.log(digest, fingerprint(digest));`,
  },
  {
    file: "src/lib/latch/pq.ts",
    doc: "/docs/keys-and-signatures",
    fns: [
      ["keygen(scheme, seed)", "Deterministic key pair from a 32 B (ML-DSA-44) or 48 B (SLH-DSA) seed"],
      ["signDigest(scheme, digest, secretKey)", "FIPS pure-mode signature with context latch/v1"],
      ["verifyDigest(scheme, digest, sig, publicKey, context?)", "true or false, never throws"],
      ["keyId(publicKey)", "keccak256 of the public key"],
      ["SCHEMES", "Sizes and standards of ml-dsa-44 and slh-dsa-sha2-128s"],
    ],
    example: `import { keygen, signDigest, verifyDigest } from "@/lib/latch/pq";

const seed = crypto.getRandomValues(new Uint8Array(32));
const { publicKey, secretKey } = keygen("ml-dsa-44", seed);
const sig = signDigest("ml-dsa-44", digest, secretKey);
verifyDigest("ml-dsa-44", digest, sig, publicKey); // true`,
  },
  {
    file: "src/lib/latch/keyfile.ts",
    doc: "/docs/keyfile-format",
    fns: [
      ["createKeyfile(scheme, password, { seed?, label? })", "Encrypted latchkey/v1 file (scrypt + AES-256-GCM)"],
      ["unlockKeyfile(keyfile, password)", "Decrypts the seed and rebuilds the key pair"],
      ["parseKeyfile(text)", "Validates and parses a keyfile"],
      ["MIN_PASSWORD", "Shortest password accepted (12 characters)"],
    ],
    example: `import { createKeyfile, unlockKeyfile } from "@/lib/latch/keyfile";

const kf = await createKeyfile("ml-dsa-44", password);
const { secretKey } = await unlockKeyfile(kf, password);`,
  },
  {
    file: "src/lib/latch/abi.ts",
    doc: "/docs/contracts",
    fns: [
      ["accountAbi, hybridAbi, controllerAbi", "ABIs for viem"],
      ["encodeAccountExecute(calls, deadline, sig)", "Calldata for LatchAccount.execute"],
      ["encodeHybridExecute(calls, deadline, mldsaSig, slhSig)", "Calldata for LatchHybridAccount.execute"],
      ["encodeControllerQueue(target, value, data, salt, sig)", "Calldata for LatchController.queue"],
      ["encodeControllerCancel(opId, sig)", "Calldata for LatchController.cancel"],
    ],
    example: `import { encodeAccountExecute } from "@/lib/latch/abi";

const data = encodeAccountExecute(calls, deadline, sig);
// send { to: account, data } from any wallet; it only pays gas`,
  },
  {
    file: "src/lib/latch/chains.ts",
    doc: "/docs/testnet",
    fns: [
      ["rhMainnet, rhTestnet, CHAINS", "viem chain definitions (4663 and 46630)"],
      ["rpcUrl(network)", "RPC URL, overridable with RH_MAINNET_RPC / RH_TESTNET_RPC"],
      ["explorer(network, kind, id)", "Explorer link for an address or transaction"],
    ],
    example: `import { CHAINS, explorer } from "@/lib/latch/chains";

explorer("testnet", "address", "0x…");`,
  },
];

const API: { method: string; path: string; what: string; example?: string }[] = [
  { method: "GET", path: "/api/inspections", what: "The 20 most recent inspections, summarized" },
  { method: "POST", path: "/api/inspections", what: "Inspect who controls an address; body {address, network}", example: `curl -X POST https://<site>/api/inspections -H 'content-type: application/json' -d '{"address":"0x…","network":"mainnet"}'` },
  { method: "GET", path: "/api/inspections/{id}", what: "One stored inspection report" },
  { method: "GET", path: "/api/exposure", what: "Networks the exposure checker knows" },
  { method: "POST", path: "/api/exposure", what: "Is this address's public key already on-chain? body {address, network}" },
  { method: "GET", path: "/api/chains", what: "Post-quantum readiness dataset for other chains" },
  { method: "GET", path: "/api/evidence", what: "Tests, gas, sizes, limitations and deployments; ?live=1 adds an eth_getCode check" },
  { method: "GET", path: "/api/network/status", what: "Robinhood Chain RPC status: block, gas price, latency" },
  { method: "GET", path: "/api/system-status", what: "Probe history behind the status page" },
  { method: "GET, POST", path: "/api/mcp", what: "Read-only MCP server (streamable HTTP) for AI agents" },
  { method: "POST", path: "/api/assistant", what: "Assistant answers as server-sent events; body {messages: [{role, content}]}" },
  { method: "GET", path: "/api/credits/state", what: "Credits status, terms and, when signed in, your balance and monitors" },
];

const ABIS: [string, string][] = [
  ["account", "LatchAccount (ML-DSA-44)"],
  ["hybrid", "LatchHybridAccount (ML-DSA-44 + SLH-DSA)"],
  ["zk-account", "LatchZKAccount (ML-DSA-44 + optional SP1 Groth16 proof)"],
  ["controller", "LatchController (timelocked admin)"],
  ["mldsa44-verifier", "MLDSA44Verifier"],
  ["slh-verifier", "SLHDSASha2128sVerifier"],
];

export default function DevelopersPage() {
  const help = cliHelp();
  return (
    <>
      <PageTitle
        title="Developers"
        lede="Everything you need to build on Latch from code: the latchkit CLI, the TypeScript functions the site itself uses, the public JSON API and the contract ABIs."
      />
      <div className="space-y-6">
        <Panel title="latchkit CLI" note={<Link className="underline underline-offset-4" href="/docs/latchkit">CLI guide</Link>}>
          <p className="mb-3 text-sm text-paper-dim">
            Run it from a checkout with <code className="hex">npx tsx cli/latchkit.ts help</code>. Everything except <code className="hex">inspect</code> works offline.
          </p>
          {help ? (
            <div>
              <div className="mb-1 flex justify-end">
                <Copy text={help} label="Copy help text" />
              </div>
              <pre className="hex overflow-x-auto border border-line bg-prussian-ink/70 p-4 text-sm leading-relaxed">{help}</pre>
            </div>
          ) : (
            <p className="text-sm text-paper-dim">The CLI source is not part of this deployment. See the CLI guide.</p>
          )}
        </Panel>

        <Panel title="TypeScript functions" note="The same code runs in the browser, the CLI and the MCP server.">
          <div className="grid gap-6 lg:grid-cols-2">
            {SDK.map((m) => (
              <section key={m.file} className="min-w-0">
                <h3 className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="hex font-semibold">{m.file}</span>
                  <Link href={m.doc} className="text-sm text-paper-dim underline-offset-4 hover:text-paper hover:underline">
                    Guide
                  </Link>
                </h3>
                <dl className="mt-2 space-y-1.5 text-sm">
                  {m.fns.map(([sig, what]) => (
                    <div key={sig}>
                      <dt className="hex text-paper">{sig}</dt>
                      <dd className="text-paper-dim">{what}</dd>
                    </div>
                  ))}
                </dl>
                <pre className="hex mt-3 overflow-x-auto border border-line bg-prussian-ink/70 p-3 text-xs leading-relaxed">{m.example}</pre>
              </section>
            ))}
          </div>
        </Panel>

        <Panel title="JSON API" note={<Link className="underline underline-offset-4" href="/docs/api">API guide</Link>}>
          <p className="mb-3 text-sm text-paper-dim">No keys needed. Errors come back as {"{error}"} with a 4xx or 5xx status. Write endpoints are rate limited per IP.</p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-left text-sm">
              <thead className="text-paper-dim">
                <tr className="border-b border-line">
                  <th className="py-2 pr-3 font-medium">Method</th>
                  <th className="py-2 pr-3 font-medium">Path</th>
                  <th className="py-2 font-medium">What it returns</th>
                </tr>
              </thead>
              <tbody>
                {API.map((a) => (
                  <tr key={`${a.method}${a.path}`} className="border-b border-line align-top last:border-0">
                    <td className="py-2 pr-3 whitespace-nowrap">{a.method}</td>
                    <td className="hex py-2 pr-3 whitespace-nowrap">{a.path}</td>
                    <td className="py-2">
                      {a.what}
                      {a.example && <code className="hex mt-1 block text-xs text-paper-dim">{a.example}</code>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel title="Contract ABIs" note={<Link className="underline underline-offset-4" href="/console/evidence">Deployed addresses</Link>}>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {ABIS.map(([file, label]) => (
              <li key={file}>
                <a
                  href={`/console/developers/abi/${file}.json`}
                  download
                  className="flex flex-col gap-0.5 border border-line-strong px-3 py-2 hover:border-paper focus-visible:outline-2 focus-visible:outline-paper"
                >
                  <span>{label}</span>
                  <span className="hex text-xs text-paper-dim">{file}.json</span>
                </a>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </>
  );
}
