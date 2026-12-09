"use client";
import { useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { cx } from "@/components/ui";

/** Accessible tab strip (arrow keys move between tabs). Controlled: the caller keeps the active value. */
export function Tabs<T extends string>({
  value,
  onChange,
  items,
  label,
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  items: { value: T; label: ReactNode; note?: ReactNode }[];
  label: string;
  className?: string;
}) {
  const id = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent, i: number) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const n = (i + d + items.length) % items.length;
    onChange(items[n].value);
    refs.current[n]?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className={cx("flex overflow-x-auto border-b border-line [scrollbar-width:none]", className)}>
      {items.map((it, i) => {
        const active = it.value === value;
        return (
          <button
            key={it.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            role="tab"
            type="button"
            id={`${id}-${it.value}`}
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(it.value)}
            onKeyDown={(e) => onKey(e, i)}
            className={cx(
              "relative shrink-0 px-3 py-2.5 text-left text-sm whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-paper",
              active ? "text-paper after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:bg-sodium" : "text-paper-dim hover:text-paper",
            )}
          >
            <span className="font-semibold">{it.label}</span>
            {it.note && <span className="ml-2 text-xs text-paper-dim">{it.note}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** A small toggle chip used for tamper and option buttons. */
export function Chip({ children, onClick, disabled, active, title }: { children: ReactNode; onClick?: () => void; disabled?: boolean; active?: boolean; title?: string }) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      aria-pressed={active}
      onClick={onClick}
      className={cx(
        "border px-2.5 py-1 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-paper",
        active ? "border-paper bg-paper text-prussian-ink" : "border-line-strong text-paper hover:border-paper",
      )}
    >
      {children}
    </button>
  );
}
