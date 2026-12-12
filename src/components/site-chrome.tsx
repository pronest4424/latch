"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Wordmark } from "./logo";
import { ButtonLink, cx } from "./ui";
import { BRAND } from "@/lib/brand";

const NAV = [
  { href: "/console/inspect", label: "Inspector" },
  { href: "/console/accounts", label: "Accounts" },
  { href: "/console/controllers", label: "Controllers" },
  { href: "/console/chains", label: "Readiness" },
  { href: "/agents", label: "For agents" },
  { href: "/docs", label: "Docs" },
];

export function SiteHeader() {
  const path = usePathname();
  // The menu belongs to the page it was opened on, so navigating closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === path;
  const setOpen = (fn: (v: boolean) => boolean) => setOpenOn(fn(open) ? path : null);
  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
  }, [open]);
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-prussian/92 backdrop-blur-sm">
      <div className="mx-auto flex h-16 max-w-[1240px] items-center gap-6 px-5">
        <Link href="/" aria-label={`${BRAND.name} home`} className="shrink-0">
          <Wordmark />
        </Link>
        <nav aria-label="Main" className="hidden flex-1 items-center gap-5 lg:flex">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className={cx("text-[0.95rem] text-paper-dim hover:text-paper", path.startsWith(n.href) && "text-paper")}>
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <XLink />
          {/* The wrapper hides it on phones (the menu has it); ButtonLink's own inline-flex would beat a hidden class. */}
          <span className="hidden sm:block">
            <ButtonLink href="/console" size="sm" className="whitespace-nowrap">
              Open console
            </ButtonLink>
          </span>
          <button
            type="button"
            className="inline-flex h-10 w-10 items-center justify-center border border-line-strong lg:hidden"
            aria-expanded={open}
            aria-controls="site-menu"
            aria-label={open ? "Close menu" : "Open menu"}
            onClick={() => setOpen((v) => !v)}
          >
            <svg width="18" height="18" viewBox="0 0 18 18" stroke="currentColor" strokeWidth="1.8" aria-hidden>
              {open ? <path d="M3 3l12 12M15 3L3 15" /> : <path d="M2 5h14M2 9h14M2 13h14" />}
            </svg>
          </button>
        </div>
      </div>
      {open && (
        <nav id="site-menu" aria-label="Main" className="sheet fixed inset-x-0 bottom-0 top-16 z-40 overflow-y-auto px-5 py-6 lg:hidden">
          <ul className="space-y-1">
            {[...NAV, { href: "/status", label: "Status" }, { href: "/console", label: "Open console" }].map((n) => (
              <li key={n.href}>
                <Link href={n.href} className="display block border-b border-line py-4 text-3xl">
                  {n.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="border-t border-line-strong bg-prussian-deep">
      <div className="mx-auto grid max-w-[1240px] gap-10 px-5 py-12 md:grid-cols-[1.3fr_1fr_1fr_1fr]">
        <div>
          <Wordmark />
          <p className="mt-3 max-w-sm text-sm text-paper-dim">
            {BRAND.tagline} Open source, not audited, and not affiliated with Robinhood. Nothing here is &ldquo;quantum-proof&rdquo;: it uses
            the NIST standards that are believed to resist known quantum attacks.
          </p>
          <a
            href="https://heyresearch.xyz/project/latch?utm_source=badge&utm_medium=html"
            target="_blank"
            rel="noopener noreferrer"
            className="mt-5 inline-block"
          >
            {/* HEY Research Lab's own badge (its status, in its words); a plain img because it is an external SVG. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="https://heyresearch.xyz/api/badge/latch?theme=dark"
              alt="LATCH on HEY Research Lab"
              width={440}
              height={120}
              loading="lazy"
              className="h-auto w-full max-w-[360px]"
            />
          </a>
        </div>
        <FooterCol
          title="Use"
          links={[
            ["/console/inspect", "Authority inspector"],
            ["/console/accounts", "Post-quantum accounts"],
            ["/console/controllers", "Admin controllers"],
            ["/console/risk", "Exposure checker"],
            ["/console/chains", "Chain readiness"],
          ]}
        />
        <FooterCol
          title="Build"
          links={[
            ["/docs/latchkit", "latchkit CLI"],
            ["/docs/sdk", "SDK"],
            ["/agents", "MCP server"],
            ["/docs/api", "HTTP API"],
            ["/docs/contracts", "Contracts"],
          ]}
        />
        <FooterCol
          title="Check"
          links={[
            ["/console/evidence", "Tests and gas"],
            ["/status", "System status"],
            ["/docs/security-model", "Security model"],
            ["/docs/limitations", "Limitations"],
            ...(BRAND.repo ? ([[BRAND.repo, "Source code"]] as [string, string][]) : []),
            [BRAND.x, "Latch on X"],
          ]}
        />
      </div>
    </footer>
  );
}

/** The project's X account, as the X logo. */
function XLink() {
  return (
    <a
      href={BRAND.x}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${BRAND.name} on X`}
      title={`${BRAND.name} on X`}
      className="inline-flex h-10 w-10 items-center justify-center border border-line-strong text-paper-dim transition-colors hover:text-paper"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
        <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
      </svg>
    </a>
  );
}

function FooterCol({ title, links }: { title: string; links: [string, string][] }) {
  return (
    <div>
      <h3 className="wide text-sm font-semibold">{title}</h3>
      <ul className="mt-3 space-y-2 text-sm text-paper-dim">
        {links.map(([href, label]) => (
          <li key={href}>
            <Link href={href} className="hover:text-paper">
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
