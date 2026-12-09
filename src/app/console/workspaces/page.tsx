import type { Metadata } from "next";
import { PageTitle } from "@/components/console-shell";
import { WorkspacesList } from "@/components/survey/workspaces-list";

export const metadata: Metadata = { title: "Workspaces" };

export default async function WorkspacesPage({ searchParams }: PageProps<"/console/workspaces">) {
  const sp = await searchParams;
  const address = typeof sp.address === "string" ? sp.address : "";
  const network = sp.network === "testnet" ? "testnet" : "mainnet";
  return (
    <>
      <PageTitle title="Workspaces" lede="One per contract you are moving to post-quantum keys: its latest inspection, a migration plan, and where you are in it." />
      <WorkspacesList initialAddress={address} initialNetwork={network} />
    </>
  );
}
