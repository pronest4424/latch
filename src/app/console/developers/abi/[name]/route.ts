import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { accountAbi, controllerAbi, hybridAbi, zkAccountAbi } from "@/lib/latch/abi";
import { verifierAbi } from "@/components/reference/chain-abi";

// ABI downloads for the Developers page. The SDK ABIs are the hand-written ones the site and CLI use; the
// verifier ABIs come from the Foundry build when it is present.
const SDK = { account: accountAbi, hybrid: hybridAbi, "zk-account": zkAccountAbi, controller: controllerAbi } as const;
const BUILT = { "mldsa44-verifier": "MLDSA44Verifier", "slh-verifier": "SLHDSASha2128sVerifier" } as const;

const ABI_FILES = [...Object.keys(SDK), ...Object.keys(BUILT)];

function builtAbi(contract: string): unknown {
  try {
    const out = JSON.parse(readFileSync(resolve(process.cwd(), `contracts/out/${contract}.sol/${contract}.json`), "utf8")) as { abi?: unknown };
    if (Array.isArray(out.abi)) return out.abi;
  } catch {}
  return verifierAbi;
}

export async function GET(_req: Request, ctx: RouteContext<"/console/developers/abi/[name]">) {
  const { name } = await ctx.params;
  const key = name.replace(/\.json$/, "");
  const abi = key in SDK ? SDK[key as keyof typeof SDK] : key in BUILT ? builtAbi(BUILT[key as keyof typeof BUILT]) : null;
  if (!abi) return Response.json({ error: `Unknown ABI ${name}. Available: ${ABI_FILES.map((f) => `${f}.json`).join(", ")}` }, { status: 404 });
  return new Response(JSON.stringify(abi, null, 2) + "\n", {
    headers: { "content-type": "application/json; charset=utf-8", "content-disposition": `attachment; filename="latch-${key}.abi.json"` },
  });
}
