import type { Metadata } from "next";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";
import { StatusBoard } from "@/components/status/status-board";
import { ensureFresh, systemStatus } from "@/lib/server/prober";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "System status",
  description: "Live checks of the Latch API, MCP server, inspector, Robinhood Chain RPCs and deployed contract bytecode.",
  alternates: { canonical: "/status" },
};

export default async function StatusPage() {
  await ensureFresh();
  return (
    <>
      <SiteHeader />
      <main id="main" className="sheet-quiet flex-1">
        <div className="mx-auto max-w-[1240px] px-5 py-12 lg:py-16">
          <StatusBoard initial={systemStatus()} />
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
