import type { Metadata } from "next";
import { PageTitle } from "@/components/console-shell";
import { EvidenceView } from "@/components/reference/evidence-view";
import { ButtonLink } from "@/components/ui";
import { evidence } from "@/lib/evidence";
import { deployments } from "@/lib/deployments";

export const metadata: Metadata = { title: "Evidence" };

export default function EvidencePage() {
  return (
    <>
      <PageTitle
        title="Evidence"
        lede="What has been tested, what it costs in gas, where it is deployed and what it does not do. Every number here comes from the test run report or a live chain read."
        actions={
          <ButtonLink href="/api/evidence" variant="line" size="sm" prefetch={false}>
            Raw JSON
          </ButtonLink>
        }
      />
      <EvidenceView data={evidence()} manifest={deployments()} />
    </>
  );
}
