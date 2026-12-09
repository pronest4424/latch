"use client";
import Link from "next/link";
import { useState, type ComponentProps, type ReactNode } from "react";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
export { cx };

/** A drawing on the sheet: hairline frame with registration ticks at the corners, no rounded card. */
export function Panel({
  title,
  note,
  children,
  className,
  tone = "blue",
  id,
}: {
  title?: ReactNode;
  note?: ReactNode;
  children: ReactNode;
  className?: string;
  tone?: "blue" | "deep" | "paper";
  id?: string;
}) {
  return (
    <section
      id={id}
      className={cx(
        "relative border",
        tone === "paper" ? "border-prussian/25 bg-paper text-prussian-ink" : "border-line-strong",
        tone === "deep" && "bg-prussian-deep",
        tone === "blue" && "bg-prussian/60",
        className,
      )}
    >
      <Ticks />
      {(title || note) && (
        <header className={cx("flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b px-4 py-2.5", tone === "paper" ? "border-prussian/20" : "border-line")}>
          {title && <h2 className="wide text-[0.95rem] font-semibold">{title}</h2>}
          {note && <div className={cx("text-sm", tone === "paper" ? "text-prussian/70" : "text-paper-dim")}>{note}</div>}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

function Ticks() {
  const t = "pointer-events-none absolute h-2.5 w-2.5 border-current opacity-70";
  return (
    <>
      <span aria-hidden className={cx(t, "-left-px -top-px border-l border-t")} />
      <span aria-hidden className={cx(t, "-right-px -top-px border-r border-t")} />
      <span aria-hidden className={cx(t, "-bottom-px -left-px border-b border-l")} />
      <span aria-hidden className={cx(t, "-bottom-px -right-px border-b border-r")} />
    </>
  );
}

type BtnProps = { variant?: "solid" | "line" | "ghost" | "amber"; size?: "sm" | "md" } & ComponentProps<"button">;

const btn = (variant: BtnProps["variant"] = "solid", size: BtnProps["size"] = "md") =>
  cx(
    "inline-flex items-center justify-center gap-2 font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 select-none",
    size === "sm" ? "h-8 px-3 text-sm" : "h-11 px-5 text-[0.95rem]",
    variant === "solid" && "bg-paper text-prussian-ink hover:bg-white",
    variant === "line" && "border border-line-strong text-paper hover:border-paper hover:bg-white/5",
    variant === "ghost" && "text-paper-dim hover:text-paper",
    variant === "amber" && "bg-sodium text-prussian-ink hover:bg-[#ffc24f]",
  );

export function Button({ variant, size, className, ...p }: BtnProps) {
  return <button {...p} className={cx(btn(variant, size), className)} />;
}

export function ButtonLink({
  variant,
  size,
  className,
  ...p
}: { variant?: BtnProps["variant"]; size?: BtnProps["size"] } & ComponentProps<typeof Link>) {
  return <Link {...p} className={cx(btn(variant, size), className)} />;
}

export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cx("block", className)}>
      <span className="mb-1 block text-sm font-medium text-paper-dim">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-paper-dim/80">{hint}</span>}
    </label>
  );
}

export const inputCls =
  "w-full border border-line-strong bg-prussian-ink/60 px-3 py-2.5 text-paper placeholder:text-paper-dim/60 focus:border-paper focus:outline-none";

export function Input(p: ComponentProps<"input">) {
  return <input {...p} className={cx(inputCls, p.className)} />;
}

export function Textarea(p: ComponentProps<"textarea">) {
  return <textarea {...p} className={cx(inputCls, "font-mono text-sm", p.className)} />;
}

export function Select(p: ComponentProps<"select">) {
  return <select {...p} className={cx(inputCls, "appearance-auto", p.className)} />;
}

/** Status marks. Amber = ECDSA a quantum computer could take; white = post-quantum; red = critical. */
export function Mark({ tone, children }: { tone: "pq" | "ecdsa" | "critical" | "muted" | "ok"; children: ReactNode }) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1.5 whitespace-nowrap border px-1.5 py-0.5 text-xs font-semibold",
        tone === "pq" && "border-paper bg-paper text-prussian-ink",
        tone === "ok" && "border-frost/70 text-frost",
        tone === "ecdsa" && "border-sodium bg-sodium/15 text-sodium",
        tone === "critical" && "border-signal bg-signal/15 text-signal",
        tone === "muted" && "border-line-strong text-paper-dim",
      )}
    >
      {children}
    </span>
  );
}

export function Copy({ text, label = "Copy", className }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={cx("text-sm text-paper-dim underline-offset-4 hover:text-paper hover:underline", className)}
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1400);
      }}
    >
      {done ? "Copied" : label}
    </button>
  );
}

export function Hex({ value, chars = 6, href }: { value: string; chars?: number; href?: string }) {
  const s = value.length > chars * 2 + 4 ? `${value.slice(0, chars + 2)}…${value.slice(-chars)}` : value;
  return href ? (
    <a href={href} target="_blank" rel="noreferrer" title={value} className="hex underline decoration-line-strong underline-offset-4 hover:decoration-paper">
      {s}
    </a>
  ) : (
    <span title={value} className="hex">
      {s}
    </span>
  );
}

export function Stat({ value, label, tone }: { value: ReactNode; label: ReactNode; tone?: "amber" }) {
  return (
    <div>
      <div className={cx("display text-3xl", tone === "amber" && "text-sodium")}>{value}</div>
      <div className="mt-1 text-sm text-paper-dim">{label}</div>
    </div>
  );
}

export function Note({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "warn" | "error" | "ok" }) {
  return (
    <div
      role={tone === "error" ? "alert" : undefined}
      className={cx(
        "border-l-2 px-3 py-2 text-sm",
        tone === "info" && "border-paper-dim bg-white/5 text-paper-dim",
        tone === "warn" && "border-sodium bg-sodium/10 text-paper",
        tone === "error" && "border-signal bg-signal/10 text-paper",
        tone === "ok" && "border-frost bg-frost/10 text-paper",
      )}
    >
      {children}
    </div>
  );
}
