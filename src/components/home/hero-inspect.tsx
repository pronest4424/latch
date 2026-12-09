"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { isAddress } from "viem";
import { Button } from "@/components/ui";

export function HeroInspect() {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [err, setErr] = useState("");
  return (
    <form
      className="mt-8 max-w-xl"
      onSubmit={(e) => {
        e.preventDefault();
        const v = value.trim();
        if (!isAddress(v)) return setErr("Paste a Robinhood Chain address: 0x followed by 40 hex characters.");
        router.push(`/console/inspect?address=${v}&network=mainnet`);
      }}
    >
      <label htmlFor="hero-addr" className="mb-2 block text-sm text-paper-dim">
        Who can change your contract? Paste its Robinhood Chain address.
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          id="hero-addr"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setErr("");
          }}
          placeholder="0x…"
          spellCheck={false}
          autoComplete="off"
          className="h-12 min-w-0 flex-1 border border-paper/60 bg-prussian-ink/70 px-3 font-mono text-sm text-paper placeholder:text-paper-dim/60 focus:border-paper focus:outline-none"
          aria-invalid={!!err}
          aria-describedby={err ? "hero-err" : undefined}
        />
        <Button type="submit" variant="amber" className="h-12">
          Inspect authority
        </Button>
      </div>
      {err && (
        <p id="hero-err" className="mt-2 text-sm text-sodium">
          {err}
        </p>
      )}
    </form>
  );
}
