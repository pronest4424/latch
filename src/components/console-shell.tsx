"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { LatchMark } from "./logo";
import { cx } from "./ui";
import { WalletButton } from "./wallet-button";
import { Print, type PrintName } from "./print";
import { actions, useStore } from "@/lib/client/store";

const GROUPS: { name: string; items: [string, string][] }[] = [
  {
    name: "Survey",
    items: [
      ["/console", "Overview"],
      ["/console/inspect", "Inspector"],
      ["/console/workspaces", "Workspaces"],
      ["/console/risk", "Exposure"],
      ["/console/chains", "Readiness"],
    ],
  },
  {
    name: "Keys and locks",
    items: [
      ["/console/keys", "Keys"],
      ["/console/accounts", "Accounts"],
      ["/console/controllers", "Controllers"],
      ["/console/safe-guard", "Safe guard"],
      ["/console/portfolio", "Portfolio"],
      ["/console/watchtower", "Watchtower"],
    ],
  },
  {
    name: "Reference",
    items: [
      ["/console/signing-lab", "Signing lab"],
      ["/console/tools", "Dev tools"],
      ["/console/evidence", "Evidence"],
      ["/console/assistant", "Assistant"],
    ],
  },
  {
    name: "More",
    items: [
      ["/console/credits", "Credits"],
      ["/console/api-keys", "API keys"],
      ["/console/developers", "Developers"],
    ],
  },
];

function useHead() {
  const [head, setHead] = useState<{ mainnet?: string; testnet?: string; ok: boolean } | null>(null);
  useEffect(() => {
    let stop = false;
    const tick = () =>
      fetch("/api/network/status")
        .then((r) => r.json())
        .then((d: { id: string; blockNumber: string | null; reachable: boolean }[]) => {
          if (stop) return;
          setHead({
            mainnet: d.find((x) => x.id === "mainnet")?.blockNumber ?? undefined,
            testnet: d.find((x) => x.id === "testnet")?.blockNumber ?? undefined,
            ok: d.every((x) => x.reachable),
          });
        })
        .catch(() => !stop && setHead({ ok: false }));
    tick();
    const t = setInterval(tick, 20_000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, []);
  return head;
}

export function ConsoleShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const network = useStore((s) => s.network);
  const head = useHead();
  const active = (href: string) => (href === "/console" ? path === "/console" : path.startsWith(href));

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-40 border-b border-line-strong bg-prussian-deep">
        <div className="flex h-14 items-center gap-3 px-4">
          <Link href="/" className="flex items-center gap-2" aria-label="Latch home">
            <LatchMark size={24} />
            <span className="display text-lg lowercase">latch</span>
          </Link>
          <span className="hidden text-paper-dim sm:inline">/ console</span>
          <div className="ml-auto flex items-center gap-2 sm:gap-3">
            <span className="hidden items-center gap-2 text-xs text-paper-dim md:flex" title="Latest block seen by our RPC probe">
              <span className={cx("h-1.5 w-1.5", head?.ok ? "bg-frost" : "bg-sodium")} aria-hidden />
              {network === "mainnet" ? "mainnet" : "testnet"} #{(network === "mainnet" ? head?.mainnet : head?.testnet) ?? "…"}
            </span>
            <label className="sr-only" htmlFor="net">
              Network for account tools
            </label>
            <select
              id="net"
              value={network}
              onChange={(e) => actions.setNetwork(e.target.value as "mainnet" | "testnet")}
              className="h-9 border border-line-strong bg-prussian-ink px-2 text-sm"
            >
              <option value="testnet">Testnet 46630</option>
              <option value="mainnet">Mainnet 4663</option>
            </select>
            <WalletButton />
          </div>
        </div>
        <nav aria-label="Console" className="relative overflow-x-auto border-t border-line [scrollbar-width:none]">
          <ul className="flex min-w-max items-stretch px-2">
            {GROUPS.map((g, gi) => (
              <li key={g.name} className={cx("flex items-stretch", gi > 0 && "ml-2 border-l border-line pl-2")}>
                <span className="sr-only">{g.name}</span>
                {g.items.map(([href, label]) => (
                  <Link
                    key={href}
                    href={href}
                    aria-current={active(href) ? "page" : undefined}
                    className={cx(
                      "relative flex h-10 items-center px-3 text-sm whitespace-nowrap",
                      active(href) ? "text-paper after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:bg-sodium" : "text-paper-dim hover:text-paper",
                    )}
                  >
                    {label}
                  </Link>
                ))}
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <main id="main" className="sheet-quiet flex-1">
        <div className="mx-auto w-full max-w-[1240px] px-4 py-8 sm:px-6">{children}</div>
      </main>
    </div>
  );
}

export function PageTitle({ title, lede, actions: act, print }: { title: string; lede?: ReactNode; actions?: ReactNode; print?: PrintName }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div className="flex items-end gap-5">
        {print && <Print name={print} width={132} className="hidden shrink-0 sm:block" />}
        <div>
        <h1 className="display text-4xl sm:text-5xl">{title}</h1>
        {lede && <p className="mt-3 max-w-2xl text-paper-dim">{lede}</p>}
        </div>
      </div>
      {act && <div className="flex flex-wrap gap-2">{act}</div>}
    </div>
  );
}
