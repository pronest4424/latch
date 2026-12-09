import type { Metadata } from "next";
import { PageTitle } from "@/components/console-shell";
import { DevTools } from "@/components/reference/dev-tools";

export const metadata: Metadata = { title: "Dev tools" };

export default function ToolsPage() {
  return (
    <>
      <PageTitle
        title="Dev tools"
        lede="Compute the exact digest a Latch contract checks, take apart an execute, queue or cancel call, and check a post-quantum signature. Reads use the network chosen in the header; nothing is sent."
      />
      <DevTools />
    </>
  );
}
