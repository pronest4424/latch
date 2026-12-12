import type { Metadata } from "next";
import { PageTitle } from "@/components/console-shell";
import { WatchtowerPanel } from "@/components/reference/watchtower-panel";

export const metadata: Metadata = { title: "Watchtower" };

export default function WatchtowerPage() {
  return (
    <>
      <PageTitle
        title="Watchtower"
        lede="Alerts when a Latch account, controller or Safe guard you watch does something: a queued change, a key rotation, a recovery, a break-glass pause. Sent to your webhook or a Telegram chat."
      />
      <WatchtowerPanel />
    </>
  );
}
