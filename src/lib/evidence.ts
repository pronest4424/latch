import data from "@/data/evidence.json";

export type GasRow = { id: string; operation: string; gas: number; note?: string };
export type Suite = { name: string; file: string; passed: number; failed: number; tests: { name: string; ok: boolean; gas?: number }[] };
export type Evidence = {
  updatedAt: string | null;
  releaseStage: "local" | "testnet" | "mainnet";
  audited: boolean;
  algorithm: Record<string, string>;
  gas: GasRow[];
  suites: Suite[];
  sizes: { contract: string; runtimeBytes: number; initBytes: number }[];
  limitations: string[];
  compiler?: Record<string, string | number | boolean>;
};

export function evidence(): Evidence {
  return data as unknown as Evidence;
}

export function gasOf(id: string): number | null {
  return evidence().gas.find((g) => g.id === id)?.gas ?? null;
}
