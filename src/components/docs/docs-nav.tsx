"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { cx } from "@/components/ui";
import { DocsSearch } from "./docs-search";

export type NavGroup = { group: string; docs: { slug: string; title: string }[] };

function NavList({ groups, path }: { groups: NavGroup[]; path: string }) {
  return (
    <div className="space-y-6">
      {groups.map((g) => (
        <div key={g.group}>
          <h2 className="wide text-sm font-semibold text-prussian">{g.group}</h2>
          <ul className="mt-2 space-y-px border-l border-prussian/20">
            {g.docs.map((d) => {
              const href = `/docs/${d.slug}`;
              const active = path === href;
              return (
                <li key={d.slug}>
                  <Link
                    href={href}
                    aria-current={active ? "page" : undefined}
                    className={cx(
                      "-ml-px block border-l-2 py-1 pl-3 text-[0.93rem] leading-snug",
                      active ? "border-prussian font-semibold text-prussian-ink" : "border-transparent text-prussian/75 hover:border-prussian/40 hover:text-prussian-ink",
                    )}
                  >
                    {d.title}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** Left navigation: a sticky column on large screens, a disclosure menu on phones. Search sits on top of both. */
export function DocsNav({ groups }: { groups: NavGroup[] }) {
  const path = usePathname();
  // The menu remembers the page it was opened on, so it closes by itself after navigation.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === path;
  const current = groups.flatMap((g) => g.docs).find((d) => `/docs/${d.slug}` === path);

  return (
    <>
      {/* Phones and tablets */}
      <div className="sticky top-16 z-30 -mx-5 border-b border-prussian/20 bg-paper/95 px-5 py-2.5 backdrop-blur-sm lg:hidden">
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="flex h-10 min-w-0 flex-1 items-center justify-between gap-2 border border-prussian/30 px-3 text-left text-[0.95rem]"
            aria-expanded={open}
            aria-controls="docs-menu"
            onClick={() => setOpenOn(open ? null : path)}
          >
            <span className="truncate">{current ? current.title : "Browse the docs"}</span>
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden className={cx("shrink-0 transition-transform", open && "rotate-180")}>
              <path d="M2 5l5 5 5-5" />
            </svg>
          </button>
          <DocsSearch compact />
        </div>
        {open && (
          <nav id="docs-menu" aria-label="Docs" className="max-h-[70dvh] overflow-y-auto py-4">
            <NavList groups={groups} path={path} />
          </nav>
        )}
      </div>

      {/* Large screens */}
      <aside className="hidden lg:block">
        <div className="sticky top-16 max-h-[calc(100dvh-4rem)] overflow-y-auto py-8 pr-2">
          <DocsSearch />
          <nav aria-label="Docs" className="mt-6">
            <NavList groups={groups} path={path} />
          </nav>
        </div>
      </aside>
    </>
  );
}
