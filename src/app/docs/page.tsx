import type { Metadata } from "next";
import Link from "next/link";
import { groupedDocs, getDoc } from "@/lib/docs";

export const metadata: Metadata = {
  title: "Docs",
  description: "How Latch works: post-quantum keys, smart accounts, timelocked controllers, the console, the contracts, latchkit, the API and the MCP server.",
  alternates: { canonical: "/docs" },
};

const START = [
  ["introduction", "What Latch protects, and what it does not."],
  ["quick-start", "Make a key, create a testnet account, sign and relay a payment."],
  ["quantum-threat", "Why ECDSA admin keys are the weak point, with sources."],
  ["controllers", "Put an owner or upgrade key behind a public timelock."],
] as const;

export default function DocsIndex() {
  const groups = groupedDocs();
  return (
    <main id="main" className="py-10 lg:py-14">
      <h1 className="display text-[2.4rem] sm:text-5xl">Latch docs</h1>
      <p className="mt-4 max-w-2xl text-lg text-prussian/80">
        How to move the keys that control contracts and treasuries on Robinhood Chain to NIST post-quantum signatures, and how
        every part of Latch works, from the Solidity verifiers to the command line.
      </p>

      <h2 className="wide mt-12 text-xl font-semibold">Start here</h2>
      <ul className="mt-4 grid gap-px border border-prussian/25 bg-prussian/25 sm:grid-cols-2">
        {START.map(([slug, text]) => {
          const d = getDoc(slug);
          if (!d) return null;
          return (
            <li key={slug} className="bg-paper">
              <Link href={`/docs/${slug}`} className="group block h-full p-5 hover:bg-white/70">
                <span className="wide block text-lg font-semibold underline decoration-prussian/30 underline-offset-4 group-hover:decoration-prussian">
                  {d.title}
                </span>
                <span className="mt-1.5 block text-[0.95rem] text-prussian/75">{text}</span>
              </Link>
            </li>
          );
        })}
      </ul>

      <h2 className="wide mt-14 text-xl font-semibold">Every page</h2>
      <div className="mt-4 grid gap-x-10 gap-y-10 md:grid-cols-2">
        {groups.map((g) => (
          <section key={g.group} aria-labelledby={`g-${g.group}`}>
            <h3 id={`g-${g.group}`} className="border-b border-prussian/25 pb-2 font-semibold">
              {g.group}
            </h3>
            <ul className="divide-y divide-prussian/10">
              {g.docs.map((d) => (
                <li key={d.slug}>
                  <Link href={`/docs/${d.slug}`} className="block py-2.5 hover:bg-white/60">
                    <span className="font-medium">{d.title}</span>
                    {d.description && <span className="mt-0.5 block text-sm text-prussian/70">{d.description}</span>}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </main>
  );
}
