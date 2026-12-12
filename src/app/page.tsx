import Link from "next/link";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";
import { ButtonLink, Mark } from "@/components/ui";
import { Print, type PrintName } from "@/components/print";
import { HeroInspect } from "@/components/home/hero-inspect";
import { SigningDemo } from "@/components/home/signing-demo";
import { DelayRuler } from "@/components/home/delay-ruler";
import { LiveHead } from "@/components/home/live-head";
import { LatticeFigure } from "@/components/home/lattice-figure";
import { evidence, gasOf } from "@/lib/evidence";
import { readiness } from "@/lib/readiness";

export default function Home() {
  const ev = evidence();
  const verify44 = gasOf("mldsa44.verifyExpanded");
  const verify44Cold = gasOf("mldsa44.verify");
  const verifySlh = gasOf("slh128s.verify");
  const chains = readiness().chains;
  const ladder = ["not-started", "planned", "in-progress", "ready"] as const;

  return (
    <>
      <SiteHeader />
      <main id="main" className="flex-1">
        {/* HERO */}
        <section className="sheet relative overflow-hidden border-b border-line-strong">
          <div className="mx-auto grid max-w-[1240px] gap-10 px-5 pb-16 pt-14 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] lg:pb-24 lg:pt-20">
            <div className="relative z-10">
              <LiveHead />
              <h1 className="display mt-6 text-[2.6rem] sm:text-6xl lg:text-[4.6rem]">
                Move the keys that run your contracts off ECDSA.
              </h1>
              <p className="mt-6 max-w-xl text-lg text-paper-dim">
                The owner, upgrade and treasury keys of most Robinhood Chain contracts are secp256k1 keys. A large enough quantum
                computer could recover them from public data. Latch puts that power behind NIST&rsquo;s post-quantum signatures,
                checked on-chain in Solidity.
              </p>
              <HeroInspect />
              <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-sm">
                <Link href="/console/accounts" className="underline decoration-line-strong underline-offset-4 hover:decoration-paper">
                  Create a post-quantum account
                </Link>
                <Link href="/console/controllers" className="underline decoration-line-strong underline-offset-4 hover:decoration-paper">
                  Put an admin key behind a timelock
                </Link>
              </div>
            </div>
            <LatticeFigure />
          </div>
        </section>

        {/* THREAT: a real sequence, so it is numbered */}
        <section className="border-b border-line-strong bg-prussian-deep">
          <div className="mx-auto max-w-[1240px] px-5 py-20">
            <div className="grid gap-10 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
              <div>
                <h2 className="display text-4xl sm:text-5xl">How an admin key gets taken</h2>
                <p className="mt-5 max-w-md text-paper-dim">
                  Nobody can do step four today. The problem is that steps one to three are happening now, and the data they
                  produce never goes away.
                </p>
              </div>
              <ol className="grid gap-px bg-line sm:grid-cols-2">
                {[
                  [
                    "A key signs once",
                    "The first transaction from an address publishes its full secp256k1 public key. Every Safe owner and deployer that has ever sent a transaction is in this state.",
                  ],
                  [
                    "The chain keeps it",
                    "Blocks are public and permanent. Anyone can index every exposed key and the contracts each one controls, today, for free.",
                  ],
                  [
                    "Shor's algorithm",
                    "On a large fault-tolerant quantum computer, Shor's 1994 algorithm solves the discrete-log problem that ECDSA rests on, recovering the private key from the public one.",
                  ],
                  [
                    "A forged admin call",
                    "With the private key, an attacker signs upgradeTo, transferOwnership or a treasury transfer. The contract cannot tell it from the real owner.",
                  ],
                ].map(([t, d], i) => (
                  <li key={t} className="bg-prussian-deep p-6">
                    <span className={`display text-5xl ${i === 3 ? "text-sodium" : "text-paper/40"}`}>{i + 1}</span>
                    <h3 className="wide mt-3 text-lg font-semibold">{t}</h3>
                    <p className="mt-2 text-sm text-paper-dim">{d}</p>
                  </li>
                ))}
              </ol>
            </div>
            <p className="mt-8 max-w-3xl text-xs text-paper-dim">
              Sources: P. W. Shor, &ldquo;Algorithms for quantum computation: discrete logarithms and factoring&rdquo;, FOCS 1994,{" "}
              <a className="underline" href="https://doi.org/10.1109/SFCS.1994.365700">
                doi:10.1109/SFCS.1994.365700
              </a>
              ; R. Babbush et al. (2026), estimating fewer than 1,200 logical qubits to break 256-bit elliptic-curve keys,{" "}
              <a className="underline" href="https://arxiv.org/abs/2603.28846">
                arXiv:2603.28846
              </a>
              ; NIST IR 8547, &ldquo;Transition to post-quantum cryptography standards&rdquo; (final, Oct 2026: quantum-vulnerable signatures
              deprecated after 2030, disallowed after 2035),{" "}
              <a className="underline" href="https://doi.org/10.6028/NIST.IR.8547">
                doi:10.6028/NIST.IR.8547
              </a>
              .
            </p>
          </div>
        </section>

        {/* THREE LOCKS */}
        <section className="sheet border-b border-line-strong">
          <div className="mx-auto max-w-[1240px] px-5 py-20">
            <h2 className="display max-w-3xl text-4xl sm:text-5xl">Three locks, one rule: the wallet that sends a transaction has no say</h2>
            <p className="mt-5 max-w-2xl text-paper-dim">
              Any ordinary wallet can relay a Latch transaction and pay its gas. Only a post-quantum signature over the exact call
              decides whether it runs.
            </p>

            <div className="mt-14 grid gap-14 lg:grid-cols-3 lg:gap-8">
              <Lock
                name="Post-quantum account"
                print="account"
                standard="ML-DSA-44, FIPS 204"
                href="/console/accounts"
                cta="Create an account"
                text="A smart account that runs a batch of calls only with an ML-DSA signature, verified in Solidity. Daily ETH limit, raises wait a day, optional guardian recovery."
                drawing={<AccountDrawing />}
              />
              <Lock
                name="Hybrid account"
                print="hybrid"
                standard="ML-DSA-44 + SLH-DSA-SHA2-128s"
                href="/console/accounts?hybrid=1"
                cta="Create a hybrid account"
                text="Needs two signatures over the same digest: one from a lattice scheme, one from a hash-based scheme. If one family is ever broken, the other still holds."
                drawing={<HybridDrawing />}
              />
              <Lock
                name="Timelocked admin controller"
                print="controller"
                standard="ML-DSA-44, 1 hour to 30 days"
                href="/console/controllers"
                cta="Deploy a controller"
                text="Hand it owner(), ProxyAdmin or DEFAULT_ADMIN_ROLE. Every change needs an ML-DSA signature and then waits in public, so users can read it and leave before it runs."
                drawing={<ControllerDrawing />}
              />
            </div>

            <div className="mt-16 border-t border-line pt-10">
              <h3 className="wide text-xl font-semibold">Try the controller&rsquo;s wait</h3>
              <div className="mt-6 max-w-3xl">
                <DelayRuler />
              </div>
            </div>
          </div>
        </section>

        {/* LIVE SIGNING */}
        <section className="border-b border-line-strong bg-prussian-deep">
          <div className="mx-auto max-w-[1240px] px-5 py-20">
            <h2 className="display text-4xl sm:text-5xl">Sign something now</h2>
            <div className="mt-10">
              <SigningDemo />
            </div>
          </div>
        </section>

        {/* COST */}
        <section className="sheet border-b border-line-strong">
          <div className="mx-auto max-w-[1240px] px-5 py-20">
            <div className="grid gap-12 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
              <div>
                <h2 className="display text-4xl sm:text-5xl">What it costs on-chain</h2>
                <p className="mt-5 max-w-md text-paper-dim">
                  ECDSA is cheap because the EVM has a precompile for it. Post-quantum signatures are bigger and are checked in
                  ordinary contract code, so they cost far more gas. On an L2 that is still cents, and admin keys sign rarely.
                </p>
                <Link href="/console/evidence" className="mt-6 inline-block underline decoration-line-strong underline-offset-4 hover:decoration-paper">
                  Every gas figure and test run
                </Link>
              </div>
              <CostBars ecrecover={3000} mldsa={verify44} mldsaCold={verify44Cold} slh={verifySlh} updatedAt={ev.updatedAt} />
            </div>
          </div>
        </section>

        {/* READINESS */}
        <section className="border-b border-line-strong bg-prussian-deep">
          <div className="mx-auto max-w-[1240px] px-5 py-20">
            <div className="flex flex-wrap items-end justify-between gap-6">
              <h2 className="display max-w-2xl text-4xl sm:text-5xl">Where other chains stand</h2>
              <ButtonLink href="/console/chains" variant="line">
                Open the readiness tracker
              </ButtonLink>
            </div>
            {chains.length > 0 ? (
              <ul className="mt-10 grid gap-px bg-line sm:grid-cols-2 lg:grid-cols-3">
                {chains.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-4 bg-prussian-deep px-4 py-3">
                    <Link href={`/console/chains/${c.id}`} className="font-medium hover:underline">
                      {c.name}
                    </Link>
                    <span className="flex items-center gap-1" aria-label={`Status: ${c.status}`}>
                      {ladder.map((s, i) => (
                        <span
                          key={s}
                          className={`h-2.5 w-5 ${i <= ladder.indexOf(c.status) ? (c.status === "ready" ? "bg-paper" : "bg-sodium") : "bg-white/10"}`}
                        />
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="mt-4 text-xs text-paper-dim">
              Each bar shows the furthest public step: not started, planned, in progress, usable on mainnet. Every entry links its sources.
            </p>
          </div>
        </section>

        {/* DEVELOPERS */}
        <section className="sheet border-b border-line-strong">
          <div className="mx-auto grid max-w-[1240px] gap-12 px-5 py-20 lg:grid-cols-2">
            <div>
              <h2 className="display text-4xl sm:text-5xl">Offline keys, plain commands</h2>
              <p className="mt-5 max-w-md text-paper-dim">
                latchkit makes encrypted keyfiles, computes the digest of what you are about to approve, shows it as ten words to
                compare with the site, and signs. Keys made in the browser open in the CLI and the other way round.
              </p>
              <div className="mt-6 flex flex-wrap gap-3">
                <ButtonLink href="/docs/latchkit">Read the latchkit guide</ButtonLink>
                <ButtonLink href="/agents" variant="line">
                  Connect an AI agent (MCP)
                </ButtonLink>
              </div>
            </div>
            <pre className="overflow-x-auto border border-line-strong bg-prussian-ink p-5 text-[0.82rem] leading-relaxed">
              <code>
                <span className="text-paper-dim">$ </span>latchkit keygen --scheme ml-dsa-44 --out admin.latchkey.json{"\n"}
                <span className="text-paper-dim">keyId    0x8b38ffeb…f93d80</span>
                {"\n\n"}
                <span className="text-paper-dim">$ </span>latchkit digest controller --chain 46630 \{"\n"}
                {"    "}--controller 0x… --nonce 0 --action queue \{"\n"}
                {"    "}--target 0x… --data 0xf2fde38b… --salt 0x01{"\n"}
                <span className="text-paper-dim">fingerprint  atom tower quantum fiscal prize trial chair error planet rebuild</span>
                {"\n\n"}
                <span className="text-paper-dim">$ </span>latchkit sign admin.latchkey.json 0x0e5c… --out queue.sig{"\n"}
                <span className="text-paper-dim">Do these ten words match the other screen? [y/N]</span>
              </code>
            </pre>
          </div>
        </section>

        {/* FAQ */}
        <section className="bg-prussian-deep">
          <div className="mx-auto max-w-[900px] px-5 py-20">
            <h2 className="display text-4xl sm:text-5xl">Questions</h2>
            <div className="mt-10 divide-y divide-line border-y border-line">
              {FAQ.map(([q, a]) => (
                <details key={q} className="group py-5">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-lg font-medium">
                    {q}
                    <span aria-hidden className="text-2xl text-paper-dim transition-transform group-open:rotate-45">
                      +
                    </span>
                  </summary>
                  <p className="mt-3 max-w-[68ch] text-paper-dim">{a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}

const FAQ: [string, string][] = [
  [
    "What does Latch protect, exactly?",
    "Authority: who can upgrade a contract, change its owner, grant roles or move a treasury. It moves that authority from ECDSA keys to post-quantum keys. It does not change how ordinary users of your contract sign their own transactions.",
  ],
  [
    "Which algorithms?",
    "ML-DSA-44 (NIST FIPS 204, a module-lattice scheme) for every account and controller, plus SLH-DSA-SHA2-128s (NIST FIPS 205, hash-based) as the second signature in hybrid accounts. Both are verified in full on-chain, in Solidity, with the context string latch/v1.",
  ],
  [
    "Where are my keys?",
    "On your device. The console keeps keyfiles in this browser, encrypted with your password (scrypt + AES-256-GCM), and the CLI keeps them as files. The server never sees a key or a seed and never signs anything.",
  ],
  [
    "What if ML-DSA turns out to be weak?",
    "Rotate to a new key through a signed self-call, or use a hybrid account from the start: it needs an SLH-DSA signature too, whose security rests only on SHA-256.",
  ],
  [
    "Is it audited?",
    "No. The contracts are tested against signatures from the @noble/post-quantum library, including tampered ones, but they have not had an independent audit. Treat it as testnet software until one is published.",
  ],
  [
    "Is this a Robinhood product?",
    "No. Latch is an independent open-source project that runs on Robinhood Chain, a public network. It is not affiliated with or endorsed by Robinhood.",
  ],
  [
    "Is there a token?",
    "Yes: LATCH, an ERC-20 on Robinhood Chain mainnet at 0x06629946F09d1ccC242a45e15836376DD45607A0. It is the only token that is ours. Nothing on the site needs it; its one use is a holder discount on paid credits. It gives no power over any account or controller, and we make no promises about its price.",
  ],
];

function Lock({ name, standard, text, drawing, href, cta, print }: { name: string; standard: string; text: string; drawing: React.ReactNode; href: string; cta: string; print: PrintName }) {
  return (
    <article className="flex flex-col">
      <div className="aspect-[4/3] border border-line-strong bg-prussian-ink/40 p-4">{drawing}</div>
      <div className="mt-5 flex items-center gap-4">
        <Print name={print} width={84} />
        <div>
          <h3 className="wide text-xl font-semibold">{name}</h3>
          <p className="mt-1 text-sm text-frost">{standard}</p>
        </div>
      </div>
      <p className="mt-3 flex-1 text-paper-dim">{text}</p>
      <Link href={href} className="mt-4 self-start underline decoration-line-strong underline-offset-4 hover:decoration-paper">
        {cta}
      </Link>
    </article>
  );
}

const sw = { stroke: "currentColor", fill: "none", strokeWidth: 1.4 } as const;

function AccountDrawing() {
  return (
    <svg viewBox="0 0 320 240" className="h-full w-full" role="img" aria-label="A relaying wallet sends a signed call; the account checks the ML-DSA signature with the verifier, then runs the calls">
      <g {...sw}>
        <rect x="14" y="30" width="80" height="44" strokeDasharray="4 3" />
        <rect x="120" y="90" width="86" height="64" />
        <rect x="230" y="30" width="76" height="44" />
        <rect x="230" y="164" width="76" height="44" />
        <path d="M94 52 C110 52 112 110 120 110" />
        <path d="M206 112 C220 112 222 52 230 52" />
        <path d="M206 132 C220 132 222 186 230 186" />
      </g>
      <g fill="currentColor" fontSize="11" fontFamily="var(--font-archivo)">
        <text x="54" y="50" textAnchor="middle">relay wallet</text>
        <text x="54" y="64" textAnchor="middle" opacity="0.7">pays gas</text>
        <text x="163" y="118" textAnchor="middle">account</text>
        <text x="163" y="134" textAnchor="middle" opacity="0.7">nonce · limit</text>
        <text x="268" y="50" textAnchor="middle">verifier</text>
        <text x="268" y="64" textAnchor="middle" opacity="0.7">ML-DSA-44</text>
        <text x="268" y="184" textAnchor="middle">your calls</text>
        <text x="268" y="198" textAnchor="middle" opacity="0.7">in order</text>
        <text x="14" y="200" fill="#ffb020">no power over the account</text>
      </g>
    </svg>
  );
}

function HybridDrawing() {
  return (
    <svg viewBox="0 0 320 240" className="h-full w-full" role="img" aria-label="Two signatures, lattice and hash-based, over the same digest; both must pass">
      <g {...sw}>
        <circle cx="70" cy="70" r="34" />
        <circle cx="70" cy="170" r="34" />
        <rect x="170" y="96" width="70" height="48" />
        <path d="M104 70 C140 70 140 110 170 110" />
        <path d="M104 170 C140 170 140 130 170 130" />
        <path d="M240 120 H300" />
        <path d="M292 114 L300 120 L292 126" />
      </g>
      <g fill="currentColor" stroke="none" opacity="0.8">
        {[0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => <circle key={`${i}${j}`} cx={56 + i * 14} cy={56 + j * 14} r="1.8" />))}
      </g>
      <g {...sw} strokeWidth={1}>
        <path d="M70 150 V160 M70 160 L58 174 M70 160 L82 174 M58 174 L52 186 M58 174 L64 186 M82 174 L76 186 M82 174 L88 186" />
      </g>
      <g fill="currentColor" fontSize="11" fontFamily="var(--font-archivo)">
        <text x="70" y="24" textAnchor="middle">lattice</text>
        <text x="70" y="222" textAnchor="middle">hash tree</text>
        <text x="205" y="124" textAnchor="middle">AND</text>
        <text x="270" y="110" textAnchor="middle" opacity="0.7">runs</text>
      </g>
    </svg>
  );
}

function ControllerDrawing() {
  return (
    <svg viewBox="0 0 320 240" className="h-full w-full" role="img" aria-label="A signed change is queued, waits in public for the delay, then anyone can execute it on the contract the controller owns">
      <g {...sw}>
        <rect x="14" y="40" width="70" height="40" />
        <line x1="84" y1="60" x2="250" y2="60" />
        <rect x="250" y="40" width="56" height="40" />
        <rect x="84" y="52" width="120" height="16" fill="rgba(255,176,32,0.18)" stroke="#ffb020" />
        <line x1="84" y1="96" x2="204" y2="96" />
        <line x1="84" y1="90" x2="84" y2="102" />
        <line x1="204" y1="90" x2="204" y2="102" />
        <rect x="200" y="150" width="106" height="60" />
        <path d="M278 80 V150" />
        <path d="M272 142 L278 150 L284 142" />
      </g>
      <g fill="currentColor" fontSize="11" fontFamily="var(--font-archivo)">
        <text x="49" y="64" textAnchor="middle">queue</text>
        <text x="278" y="64" textAnchor="middle">execute</text>
        <text x="144" y="114" textAnchor="middle" fill="#ffb020">public wait</text>
        <text x="253" y="176" textAnchor="middle">your contract</text>
        <text x="253" y="192" textAnchor="middle" opacity="0.7">owner = controller</text>
        <text x="14" y="140" opacity="0.7">cancel any time</text>
        <text x="14" y="154" opacity="0.7">with a signature</text>
      </g>
    </svg>
  );
}

function CostBars({ ecrecover, mldsa, mldsaCold, slh, updatedAt }: { ecrecover: number; mldsa: number | null; mldsaCold: number | null; slh: number | null; updatedAt: string | null }) {
  const rows = [
    { label: "ECDSA (ecrecover precompile)", gas: ecrecover, tone: "ecdsa" as const },
    { label: "ML-DSA-44 verify, in Solidity (stored expanded key, what accounts use)", gas: mldsa, tone: "pq" as const },
    { label: "ML-DSA-44 verify from the bare public key", gas: mldsaCold, tone: "pq" as const },
    { label: "SLH-DSA-SHA2-128s verify, in Solidity", gas: slh, tone: "pq" as const },
  ];
  const max = Math.max(...rows.map((r) => r.gas ?? 0), 1);
  return (
    <div>
      <table className="w-full text-sm">
        <caption className="sr-only">Gas to verify one signature</caption>
        <thead>
          <tr className="text-left text-paper-dim">
            <th className="pb-3 font-normal">Check one signature</th>
            <th className="pb-3 text-right font-normal">Gas</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className="border-t border-line">
              <td className="py-4 pr-4">
                <div>{r.label}</div>
                <div className="mt-2 h-3 w-full bg-white/5">
                  <div
                    className={r.tone === "ecdsa" ? "h-full bg-sodium" : "h-full bg-paper"}
                    style={{ width: r.gas ? `${Math.max(0.6, (r.gas / max) * 100)}%` : 0 }}
                  />
                </div>
              </td>
              <td className="py-4 text-right font-mono tabular-nums">{r.gas ? r.gas.toLocaleString("en-US") : "not measured yet"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-xs text-paper-dim">
        {updatedAt
          ? `Execution gas from forge test on ${updatedAt.slice(0, 10)}. Sizes: ML-DSA-44 public key 1,312 B and signature 2,420 B; SLH-DSA-SHA2-128s public key 32 B and signature 7,856 B; ECDSA signature 65 B.`
          : "Gas figures appear here after the contract test run."}{" "}
        <Mark tone="muted">not audited</Mark>
      </p>
    </div>
  );
}

