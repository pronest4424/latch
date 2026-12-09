import type { Metadata } from "next";
import { WorkspaceDetail } from "@/components/survey/workspace-detail";

export const metadata: Metadata = { title: "Workspace" };

export default async function WorkspacePage({ params }: PageProps<"/console/workspaces/[id]">) {
  const { id } = await params;
  return <WorkspaceDetail id={id} />;
}
