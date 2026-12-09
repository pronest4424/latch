"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { cx } from "@/components/ui";

type Entry = {
  slug: string;
  title: string;
  description: string;
  group: string;
  headings: { id: string; text: string }[];
  text: string;
};

type Hit = { href: string; title: string; group: string; where: string | null; snippet: string; score: number };

let indexPromise: Promise<Entry[]> | null = null;
const loadIndex = () =>
  (indexPromise ??= fetch("/docs/search-index.json")
    .then((r) => (r.ok ? (r.json() as Promise<Entry[]>) : Promise.reject(new Error(String(r.status)))))
    .catch((e) => {
      indexPromise = null;
      throw e;
    }));

function search(index: Entry[], q: string): Hit[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  if (!words.length) return [];
  const hits: Hit[] = [];
  for (const e of index) {
    const title = e.title.toLowerCase();
    const desc = e.description.toLowerCase();
    const text = e.text.toLowerCase();
    let score = 0;
    let ok = true;
    for (const w of words) {
      const s = (title.includes(w) ? 10 : 0) + (e.headings.some((h) => h.text.toLowerCase().includes(w)) ? 4 : 0) + (desc.includes(w) ? 3 : 0) + (text.includes(w) ? 1 : 0);
      if (!s) {
        ok = false;
        break;
      }
      score += s;
    }
    if (!ok) continue;
    const heading = e.headings.find((h) => words.every((w) => h.text.toLowerCase().includes(w))) ?? e.headings.find((h) => h.text.toLowerCase().includes(words[0]));
    const at = text.indexOf(words[0]);
    const snippet = at >= 0 ? `${at > 50 ? "…" : ""}${e.text.slice(Math.max(0, at - 50), at + 120)}…` : e.description;
    hits.push({ href: `/docs/${e.slug}${heading ? `#${heading.id}` : ""}`, title: e.title, group: e.group, where: heading?.text ?? null, snippet, score });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, 12);
}

/** "Search the docs" button plus a Ctrl/Cmd-K dialog over a prebuilt index (titles, headings, text). */
export function DocsSearch({ compact = false }: { compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [index, setIndex] = useState<Entry[] | null>(null);
  const [error, setError] = useState(false);
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const router = useRouter();
  const id = useId();

  const show = useCallback(() => {
    setOpen(true);
    loadIndex()
      .then((d) => {
        setIndex(d);
        setError(false);
      })
      .catch(() => setError(true));
  }, []);

  const close = useCallback(() => {
    setOpen(false);
    opener.current?.focus();
  }, []);

  useEffect(() => {
    // Only the large-screen instance listens for the shortcut, so one dialog opens.
    if (compact) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        show();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [compact, show]);

  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, [open]);

  const hits = useMemo(() => (index ? search(index, q) : []), [index, q]);

  const go = (h: Hit) => {
    setOpen(false);
    setQ("");
    router.push(h.href);
  };

  return (
    <>
      <button
        ref={opener}
        type="button"
        onClick={show}
        aria-haspopup="dialog"
        className={cx(
          "flex h-10 items-center gap-2 border border-prussian/30 bg-white/60 text-prussian/80 hover:border-prussian hover:text-prussian-ink",
          compact ? "w-10 justify-center" : "w-full px-3 text-[0.93rem]",
        )}
        aria-label={compact ? "Search the docs" : undefined}
      >
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
          <circle cx="7" cy="7" r="5" />
          <path d="M11 11l3.5 3.5" />
        </svg>
        {!compact && (
          <>
            <span className="flex-1 text-left">Search the docs</span>
            <kbd className="font-mono text-xs text-prussian/60">Ctrl K</kbd>
          </>
        )}
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-prussian-ink/60 px-3 pt-[10vh]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) close();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Search the docs"
            className="paper relative flex max-h-[75dvh] w-full max-w-[640px] flex-col border border-prussian/40"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                close();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setSel((s) => Math.min(s + 1, Math.max(hits.length - 1, 0)));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSel((s) => Math.max(s - 1, 0));
              } else if (e.key === "Enter" && hits[sel]) {
                e.preventDefault();
                go(hits[sel]);
              } else if (e.key === "Tab") {
                // Keep focus inside the dialog.
                e.preventDefault();
                input.current?.focus();
              }
            }}
          >
            <div className="flex items-center gap-3 border-b border-prussian/25 px-4">
              <label htmlFor={`${id}-q`} className="sr-only">
                Search the docs
              </label>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden className="shrink-0 text-prussian/60">
                <circle cx="7" cy="7" r="5" />
                <path d="M11 11l3.5 3.5" />
              </svg>
              <input
                id={`${id}-q`}
                ref={input}
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setSel(0);
                }}
                placeholder="Search titles, headings and text"
                autoComplete="off"
                spellCheck={false}
                role="combobox"
                aria-expanded={hits.length > 0}
                aria-controls={`${id}-list`}
                aria-activedescendant={hits[sel] ? `${id}-${sel}` : undefined}
                className="h-14 min-w-0 flex-1 bg-transparent text-base text-prussian-ink placeholder:text-prussian/50 focus:outline-none"
              />
              <button type="button" onClick={close} className="text-sm text-prussian/70 hover:text-prussian-ink">
                Close
              </button>
            </div>
            <div className="overflow-y-auto" aria-live="polite">
              {error ? (
                <p className="px-4 py-6 text-prussian/80">The search index did not load. Check your connection and try again.</p>
              ) : !index ? (
                <p className="px-4 py-6 text-prussian/70">Loading the index…</p>
              ) : q.trim() === "" ? (
                <p className="px-4 py-6 text-prussian/70">Type a word: for example &ldquo;guardian&rdquo;, &ldquo;fingerprint&rdquo; or &ldquo;queue&rdquo;.</p>
              ) : hits.length === 0 ? (
                <p className="px-4 py-6 text-prussian/80">No page mentions all of those words.</p>
              ) : (
                <ul id={`${id}-list`} role="listbox" aria-label="Results" className="divide-y divide-prussian/10">
                  {hits.map((h, i) => (
                    <li key={h.href} id={`${id}-${i}`} role="option" aria-selected={i === sel}>
                      <a
                        href={h.href}
                        onClick={(e) => {
                          e.preventDefault();
                          go(h);
                        }}
                        onMouseEnter={() => setSel(i)}
                        className={cx("block px-4 py-3", i === sel && "bg-prussian/[0.08]")}
                      >
                        <span className="flex flex-wrap items-baseline gap-x-2">
                          <span className="font-semibold text-prussian-ink">{h.title}</span>
                          {h.where && <span className="text-sm text-prussian/80">{h.where}</span>}
                          <span className="ml-auto text-xs text-prussian/60">{h.group}</span>
                        </span>
                        <span className="mt-1 line-clamp-2 block text-sm text-prussian/75">{h.snippet}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
