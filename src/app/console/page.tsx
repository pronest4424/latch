import type { Metadata } from "next";
import { PageTitle } from "@/components/console-shell";
import { ActivityFeed, BrowserPanel, NetworkPanel, SummaryPanel } from "@/components/survey/overview-live";
import { RecentInspections } from "@/components/survey/recent-inspections";
import { ButtonLink, Panel } from "@/components/ui";

export const metadata: Metadata = { title: "Overview" };

export default function OverviewPage() {
  return (
    <>
      <PageTitle
        title="Overview"
        lede="Find the ECDSA keys that control what you run on Robinhood Chain, then move them behind post-quantum keys."
        actions={
          <>
            <ButtonLink href="/console/inspect">Inspect a contract</ButtonLink>
            <ButtonLink href="/console/workspaces" variant="line">
              Workspaces
            </ButtonLink>
          </>
        }
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <NetworkPanel />
        <SummaryPanel />
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_1fr_1fr]">
        <Panel title="Recent inspections" className="lg:col-span-1">
          <RecentInspections limit={8} />
        </Panel>
        <ActivityFeed />
        <BrowserPanel />
      </div>
      <Panel title="Quick actions" className="mt-6">
        <div className="flex flex-wrap gap-2">
          <ButtonLink href="/console/inspect" variant="line" size="sm">
            Inspect a contract
          </ButtonLink>
          <ButtonLink href="/console/risk" variant="line" size="sm">
            Check an address
          </ButtonLink>
          <ButtonLink href="/console/keys" variant="line" size="sm">
            Make a post-quantum key
          </ButtonLink>
          <ButtonLink href="/console/chains" variant="line" size="sm">
            Compare chain readiness
          </ButtonLink>
        </div>
      </Panel>
    </>
  );
}
