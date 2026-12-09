import data from "@/data/readiness.json";

export type ReadinessStatus = "ready" | "in-progress" | "planned" | "not-started";

export type ChainReadiness = {
  id: string;
  name: string;
  chainId: number | null;
  accountSig: string;
  consensusSig: string;
  pqUserPath: { value: "native" | "smart-account" | "partial" | "none" | string; note: string; url: string };
  roadmap: { title: string; status: string; url: string; date: string }[];
  exposure: string;
  status: ReadinessStatus;
  statusNote: string;
  sources: string[];
};

export type Readiness = {
  checkedAt: string;
  method: string;
  context: { fact: string; source: string; url: string }[];
  chains: ChainReadiness[];
};

export function readiness(): Readiness {
  return data as unknown as Readiness;
}
