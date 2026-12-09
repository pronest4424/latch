import type { Metadata } from "next";
import { PageTitle } from "@/components/console-shell";
import { AssistantChat } from "@/components/reference/assistant-chat";

export const metadata: Metadata = { title: "Assistant" };

export default function AssistantPage() {
  return (
    <>
      <PageTitle print="agent"
        title="Assistant"
        lede="A read-only helper that answers from the Latch docs and live chain reads, and links to what it used. It replies in the language you write in."
      />
      <AssistantChat />
    </>
  );
}
