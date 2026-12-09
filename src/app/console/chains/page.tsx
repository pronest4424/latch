import type { Metadata } from "next";
import { PageTitle } from "@/components/console-shell";
import { ChainList } from "@/components/survey/chain-list";
import { Panel } from "@/components/ui";
import { readiness } from "@/lib/readiness";

export const metadata: Metadata = { title: "Readiness" };

export default function ChainsPage() {
  const r = readiness();
  return (
    <>
      <PageTitle print="readiness"
        title="Readiness"
        lede="Which chains let people protect funds with post-quantum signatures today, and which have a public plan. Status is the most advanced public step, not a forecast."
      />
      <Panel title="Chains" note={r.checkedAt ? `Sources checked ${r.checkedAt}` : "Not yet reviewed"}>
        <ChainList chains={r.chains} />
      </Panel>
      {r.method && (
        <Panel title="How we assign a status" className="mt-6">
          <p className="max-w-3xl text-sm text-paper-dim">{r.method}</p>
        </Panel>
      )}
    </>
  );
}
