"use client";
import { useEffect, useState } from "react";
import { cx } from "@/components/ui";
import type { TocItem } from "@/lib/docs";

/** On-page contents. Highlights the section in view on large screens; a disclosure above the text on phones. */
export function Toc({ items, variant }: { items: TocItem[]; variant: "side" | "inline" }) {
  const [active, setActive] = useState<string | null>(null);

  useEffect(() => {
    if (variant !== "side" || items.length === 0) return;
    const els = items.map((i) => document.getElementById(i.id)).filter((e): e is HTMLElement => !!e);
    const io = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActive(visible[0].target.id);
      },
      { rootMargin: "-80px 0px -65% 0px" },
    );
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, [items, variant]);

  if (items.length < 2) return null;

  const list = (
    <ul className="space-y-1.5 text-sm">
      {items.map((i) => (
        <li key={i.id} className={i.depth === 3 ? "pl-3" : undefined}>
          <a
            href={`#${i.id}`}
            className={cx("block leading-snug hover:text-prussian-ink", active === i.id ? "font-semibold text-prussian-ink" : "text-prussian/70")}
          >
            {i.text}
          </a>
        </li>
      ))}
    </ul>
  );

  if (variant === "inline") {
    return (
      <details className="my-6 border border-prussian/20 px-4 py-3 xl:hidden">
        <summary className="cursor-pointer font-semibold">On this page</summary>
        <nav aria-label="On this page" className="mt-3">
          {list}
        </nav>
      </details>
    );
  }

  return (
    <nav aria-label="On this page" className="sticky top-24">
      <h2 className="wide text-sm font-semibold">On this page</h2>
      <div className="mt-3 border-l border-prussian/20 pl-3">{list}</div>
    </nav>
  );
}
