import type { Metadata } from "next";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";
import { StatusBoard } from "@/components/status/status-board";
import { backendJson, backendOrigin } from "@/lib/server/backend";
import { ensureFresh, systemStatus, type SystemStatus } from "@/lib/server/prober";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "System status",
  description: "Live checks of the Latch API, MCP server, inspector, Robinhood Chain RPCs and deployed contract bytecode.",
  alternates: { canonical: "/status" },
};

async function loadStatus(): Promise<SystemStatus> {
  if (backendOrigin()) return (await backendJson<SystemStatus>("/api/system-status"))!;
  await ensureFresh();
  return systemStatus();
}

export default async function StatusPage() {
  const initial = await loadStatus();
  return (
    <>
      <SiteHeader />
      <main id="main" className="sheet-quiet flex-1">
        <div className="mx-auto max-w-[1240px] px-5 py-12 lg:py-16">
          <StatusBoard initial={initial} />
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
