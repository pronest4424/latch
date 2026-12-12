import type { Metadata } from "next";
import { PageTitle } from "@/components/console-shell";
import { CreditsPanel } from "@/components/reference/credits-panel";

export const metadata: Metadata = { title: "Credits" };

export default function CreditsPage() {
  return (
    <>
      <PageTitle
        title="Credits"
        lede="Bulk reports and daily monitors run on our servers. This page is where they live, and where paid credits switch on once the operator sets a treasury."
      />
      <CreditsPanel />
    </>
  );
}
