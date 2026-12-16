import type { Metadata } from "next";
import { PageTitle } from "@/components/console-shell";
import { ApiKeysPanel } from "@/components/reference/api-keys-panel";

export const metadata: Metadata = { title: "API keys" };

export default function ApiKeysPage() {
  return (
    <>
      <PageTitle
        title="API keys"
        lede="The paid API answers who controls a contract, its exposure score, a migration plan and post-quantum readiness, and watches it for admin changes. Keys and their prepaid USDG balance live here."
      />
      <ApiKeysPanel />
    </>
  );
}
