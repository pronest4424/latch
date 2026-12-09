import Link from "next/link";
import type { Metadata } from "next";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";

export const metadata: Metadata = { title: "Page not found" };

const LINKS: [string, string, string][] = [
  ["/docs", "Docs", "How Latch works, from keys to contracts."],
  ["/console/inspect", "Authority inspector", "See who can change a contract, and with which keys."],
  ["/agents", "For agents", "Guardrails and the read-only MCP server."],
  ["/status", "System status", "Live checks of the API, RPCs and contracts."],
];

export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main id="main" className="sheet flex-1">
        <div className="mx-auto grid max-w-[1240px] gap-12 px-5 py-16 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:py-24">
          <div>
            <svg viewBox="0 0 240 120" className="w-full max-w-[360px] text-paper" fill="none" stroke="currentColor" aria-hidden>
              {/* A latch with no keeper: the bolt slides out into empty space. */}
              <rect x="20" y="45" width="110" height="30" strokeWidth="2" />
              <path d="M30 75v18" strokeWidth="2" />
              <path d="M170 35h40v50h-40" strokeWidth="2" strokeDasharray="5 5" opacity="0.6" />
              <path d="M140 60h20" strokeWidth="1" opacity="0.6" />
              <path d="M136 56l-6 4 6 4M164 56l6 4-6 4" strokeWidth="1" opacity="0.6" />
              <text x="150" y="52" fontSize="9" textAnchor="middle" fill="currentColor" stroke="none" opacity="0.8">
                gap
              </text>
            </svg>
            <h1 className="display mt-10 text-5xl sm:text-6xl">Nothing latches here.</h1>
            <p className="mt-5 max-w-md text-lg text-paper-dim">
              This address does not match a page. It may have moved, or the link has a typo. Status pages for accounts and controllers live
              under <span className="font-mono text-sm">/status/account/&lt;address&gt;</span>.
            </p>
            <Link href="/" className="mt-8 inline-block underline decoration-line-strong underline-offset-4 hover:decoration-paper">
              Back to the home page
            </Link>
          </div>
          <ul className="self-end divide-y divide-line border-y border-line">
            {LINKS.map(([href, title, text]) => (
              <li key={href}>
                <Link href={href} className="group block py-5">
                  <span className="wide text-xl font-semibold underline decoration-transparent underline-offset-4 group-hover:decoration-paper">{title}</span>
                  <span className="mt-1 block text-paper-dim">{text}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
