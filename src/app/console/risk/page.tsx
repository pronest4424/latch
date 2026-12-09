import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { PageTitle } from "@/components/console-shell";
import { ExposureChecker } from "@/components/survey/exposure-checker";
import { Panel } from "@/components/ui";
import { readiness } from "@/lib/readiness";

export const metadata: Metadata = { title: "Exposure" };

// Every source below was opened and its wording checked on 2026-12-09.
const SRC = {
  shor: { label: "Shor 1994", url: "https://doi.org/10.1109/SFCS.1994.365700", title: "P. W. Shor, Algorithms for quantum computation: discrete logarithms and factoring, FOCS 1994" },
  shorArxiv: { label: "Shor 1995", url: "https://arxiv.org/abs/quant-ph/9508027", title: "P. W. Shor, Polynomial-time algorithms for prime factorization and discrete logarithms on a quantum computer (arXiv, 1995)" },
  roetteler: { label: "Roetteler et al. 2017", url: "https://arxiv.org/abs/1706.06752", title: "Roetteler, Naehrig, Svore, Lauter, Quantum resource estimates for computing elliptic curve discrete logarithms (2017), section 1" },
  babbush: { label: "Babbush, Gidney et al. 2026", url: "https://eprint.iacr.org/2026/625", title: "Securing elliptic curve cryptocurrencies against quantum vulnerabilities, IACR ePrint 2026/625" },
  accounts: { label: "ethereum.org, accounts", url: "https://ethereum.org/en/developers/docs/accounts/", title: "ethereum.org: Ethereum accounts" },
  efQuantum: { label: "ethereum.org, quantum resistance", url: "https://ethereum.org/en/roadmap/security/quantum-resistance/", title: "ethereum.org: Quantum resistance (updated 2026-10-23)" },
  buterin: { label: "Buterin 2024", url: "https://ethresear.ch/t/how-to-hard-fork-to-save-most-users-funds-in-a-quantum-emergency/18901", title: "V. Buterin, How to hard-fork to save most users' funds in a quantum emergency, ethresear.ch, 2024-03-09" },
  ir8547: { label: "NIST IR 8547", url: "https://csrc.nist.gov/pubs/ir/8547/final", title: "NIST IR 8547, Transition to post-quantum cryptography standards (final, October 2026)" },
  fips204: { label: "FIPS 204", url: "https://doi.org/10.6028/NIST.FIPS.204", title: "NIST FIPS 204, Module-Lattice-Based Digital Signature Standard (ML-DSA), August 13, 2024" },
  fips205: { label: "FIPS 205", url: "https://doi.org/10.6028/NIST.FIPS.205", title: "NIST FIPS 205, Stateless Hash-Based Digital Signature Standard (SLH-DSA), August 13, 2024" },
  erc4337: { label: "ERC-4337", url: "https://eips.ethereum.org/EIPS/eip-4337", title: "ERC-4337: Account abstraction using alt mempool" },
} as const;

function Cite({ s }: { s: keyof typeof SRC }) {
  const x = SRC[s];
  return (
    <a href={x.url} target="_blank" rel="noreferrer" title={x.title} className="ml-1 inline-block border border-line-strong px-1 text-xs leading-5 whitespace-nowrap text-paper-dim no-underline hover:border-paper hover:text-paper">
      {x.label}
    </a>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <Panel id={id} title={title} className="scroll-mt-28">
      <div className="max-w-3xl space-y-3 leading-relaxed">{children}</div>
    </Panel>
  );
}

const ANCHORS: [string, string][] = [
  ["check", "Check an address"],
  ["what-breaks", "What breaks"],
  ["harvest", "Harvest now, forge later"],
  ["most-exposed", "What is most exposed"],
  ["lower-risk", "What lowers the risk"],
];

export default function RiskPage() {
  const ctx = readiness().context ?? [];
  return (
    <>
      <PageTitle print="latch"
        title="Exposure"
        lede="Check whether an address's key has already published its public key, then read what a quantum computer would and would not break."
      />
      <nav aria-label="On this page" className="mb-6 flex flex-wrap gap-2">
        {ANCHORS.map(([id, label]) => (
          <a key={id} href={`#${id}`} className="border border-line-strong px-3 py-1 text-sm text-paper-dim hover:border-paper hover:text-paper">
            {label}
          </a>
        ))}
      </nav>

      <Panel id="check" title="Check an address" note="Live RPC reads, nothing stored except Robinhood inspections" className="scroll-mt-28">
        <ExposureChecker />
        <p className="mt-4 text-sm text-paper-dim">
          Wallets: we read code, sent-transaction count and native balance. Robinhood Chain contracts: we run the{" "}
          <Link href="/console/inspect" className="underline underline-offset-4">
            inspector
          </Link>{" "}
          and judge the keys at the bottom of its authority graph. Contracts on other chains: we say so and stop. Tokens and NFTs are not checked.
        </p>
      </Panel>

      <div className="mt-6 grid gap-6">
        <Section id="what-breaks" title="What breaks">
          <p>
            Ethereum-style wallets sign with ECDSA over the secp256k1 curve. Its safety rests on the elliptic-curve discrete logarithm problem, and Shor&apos;s
            algorithm solves discrete logarithms in polynomial time on a large quantum computer.
            <Cite s="shor" />
            <Cite s="shorArxiv" />
          </p>
          <p>
            How large? A 2017 estimate for a 256-bit prime-field curve put it at 2,330 logical qubits and about 1.26 × 10¹¹ Toffoli gates.
            <Cite s="roetteler" /> A 2026 estimate for secp256k1 itself is far lower: at most 1,200 logical qubits and 90 million Toffoli gates (or 1,450 and
            70 million).
            <Cite s="babbush" /> Logical qubits are error-corrected; no machine of that size exists today.
          </p>
          <p>
            What breaks is the step from public key to private key. An address is the last 20 bytes of the Keccak-256 hash of the public key, so an address
            alone does not hand over the public key.
            <Cite s="accounts" />
          </p>
        </Section>

        <Section id="harvest" title="Harvest now, forge later">
          <p>
            For encrypted data, NIST warns of &ldquo;harvest now, decrypt later&rdquo;: record ciphertext today, decrypt it once quantum computers mature.
            NIST also notes that a signature check stays sound as long as the algorithm and key are secure at the moment the check is made.
            <Cite s="ir8547" />
          </p>
          <p>
            Blockchains turn that into a long-lived risk: a public key published on-chain stays there, and if the same key still controls funds or a
            contract on the day a large quantum computer runs, the key can be derived and new transactions forged. ethereum.org describes exactly this
            for exposed public keys.
            <Cite s="efQuantum" />
          </p>
        </Section>

        <Section id="most-exposed" title="What is most exposed">
          <p>
            Any account that has sent a transaction has its public key on-chain; accounts that have only received funds have not exposed it.
            <Cite s="efQuantum" />
            <Cite s="buterin" />
          </p>
          <p>
            Not having signed yet is only partial cover: a fast enough quantum computer could attack the first spend while it waits in the public mempool.
            <Cite s="babbush" />
          </p>
          <p>
            For a contract, the key that matters is whoever can change it: the owner, the proxy admin who can replace its code, role admins, Safe owners.
            One exposed admin key can matter more than many wallets. The{" "}
            <Link href="/console/inspect" className="underline underline-offset-4">
              inspector
            </Link>{" "}
            follows those paths on Robinhood Chain and marks each ECDSA key it finds.
          </p>
        </Section>

        <Section id="lower-risk" title="What lowers the risk">
          <p>
            NIST published two post-quantum signature standards on August 13, 2024: ML-DSA (lattice-based) and SLH-DSA (hash-based).
            <Cite s="fips204" />
            <Cite s="fips205" /> NIST plans to deprecate quantum-vulnerable signatures such as ECDSA after 2030 and disallow them after 2035.
            <Cite s="ir8547" />
          </p>
          <p>
            Smart-contract accounts can check a different signature scheme, so an account can move to a post-quantum scheme without waiting for the whole
            protocol.
            <Cite s="erc4337" />
            <Cite s="efQuantum" />
          </p>
          <p>
            Latch is built for this on Robinhood Chain: smart accounts and timelocked controllers that only move with an ML-DSA-44 signature (or ML-DSA
            plus SLH-DSA). Practical steps: stop reusing a key that has signed for long-held value, move admin powers behind a post-quantum controller, and
            re-inspect after every upgrade. Latch is not audited.
          </p>
        </Section>

        {ctx.length > 0 && (
          <Panel title="More context" note={`From our readiness research, checked ${readiness().checkedAt || "recently"}`}>
            <ul className="max-w-3xl space-y-2">
              {ctx.map((c) => (
                <li key={c.fact}>
                  {c.fact}
                  <a href={c.url} target="_blank" rel="noreferrer" className="ml-1 inline-block border border-line-strong px-1 text-xs leading-5 text-paper-dim hover:text-paper">
                    {c.source}
                  </a>
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </div>
    </>
  );
}
