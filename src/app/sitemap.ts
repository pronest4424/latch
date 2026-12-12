import type { MetadataRoute } from "next";
import { BRAND } from "@/lib/brand";
import { docMetas } from "@/lib/docs";

// Public routes. Console routes are listed where they are pages people can land on.
const ROUTES: [string, number][] = [
  ["/", 1],
  ["/docs", 0.9],
  ["/agents", 0.8],
  ["/status", 0.5],
  ["/console", 0.8],
  ["/console/inspect", 0.8],
  ["/console/workspaces", 0.4],
  ["/console/risk", 0.7],
  ["/console/chains", 0.7],
  ["/console/keys", 0.6],
  ["/console/accounts", 0.7],
  ["/console/controllers", 0.7],
  ["/console/safe-guard", 0.5],
  ["/console/portfolio", 0.4],
  ["/console/signing-lab", 0.6],
  ["/console/tools", 0.5],
  ["/console/evidence", 0.6],
  ["/console/assistant", 0.4],
  ["/console/developers", 0.4],
  ["/llms.txt", 0.3],
];

export default function sitemap(): MetadataRoute.Sitemap {
  const site = (process.env.NEXT_PUBLIC_APP_URL ?? BRAND.domain).replace(/\/$/, "");
  const now = new Date();
  return [
    ...ROUTES.map(([path, priority]) => ({ url: `${site}${path}`, lastModified: now, priority })),
    ...docMetas().map((d) => ({ url: `${site}/docs/${d.slug}`, lastModified: now, priority: d.group === "Start" ? 0.8 : 0.6 })),
  ];
}
