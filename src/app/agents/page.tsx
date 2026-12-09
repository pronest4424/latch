import type { Metadata } from "next";
import Link from "next/link";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";
import { ButtonLink, Panel } from "@/components/ui";
import { Print } from "@/components/print";
import { GuardrailSim } from "@/components/agents/guardrail-sim";
import { McpProbe, McpSetup, ToolCards } from "@/components/agents/mcp-setup";
import { MCP_TOOLS } from "@/lib/mcp/server";
import { docMetas } from "@/lib/docs";

export const metadata: Metadata = {
  title: "For AI agents",
  description:
    "What an AI agent can and cannot do with a Latch account: it proposes, a person holds the post-quantum key, and the contract caps ETH per day. Plus the public read-only MCP server.",
  alternates: { canonical: "/agents" },
};

const CAN = [
  "Read any contract's authority and say which keys are exposed ECDSA keys.",
  "Build the exact digest of a payment or an admin change, with its ten-word fingerprint.",
  "Check a post-quantum signature, read the docs and the live network status.",
  "Hand a ready-to-sign request to the person who holds the key.",
];
const CANNOT = [
  "Sign anything through Latch. The MCP server holds no key and never signs or sends a transaction.",
  "Move more native ETH in a day than the account's cap, even with a valid signature.",
  "Raise the cap today: a raise waits one day in public and can be dropped.",
  "Replace the key through the guardian without a public wait the key holder can veto.",
];

export default function AgentsPage() {
  const tools = Object.entries(MCP_TOOLS).map(([name, t]) => ({ name, title: t.title, description: t.description, kind: t.kind, prompt: t.prompt }));
  const docsCount = docMetas().length;

  return (
    <>
      <SiteHeader />
      <main id="main" className="flex-1">
        <section className="sheet border-b border-line-strong">
          <div className="mx-auto max-w-[1240px] px-5 pb-16 pt-14 lg:pb-20 lg:pt-20">
            <Print name="agent" width={360} className="mb-6 hidden lg:float-right lg:mb-0 lg:ml-10 lg:block" />
            <McpProbe />
            <h1 className="display mt-6 max-w-4xl text-[2.5rem] sm:text-6xl lg:text-[4.2rem]">Let an agent do the work. Keep the key with a person.</h1>
            <p className="mt-6 max-w-2xl text-lg text-paper-dim">
              An AI agent can prepare payments and admin changes for a Latch account. It cannot sign them: the post-quantum key stays with a
              person or a signing policy you run. The account itself caps how much ETH leaves per day, and makes every raise and every
              guardian recovery wait in public.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <ButtonLink href="#mcp-setup">Connect the MCP server</ButtonLink>
              <ButtonLink href="#simulator" variant="line">
                Try the guardrails
              </ButtonLink>
              <ButtonLink href="/llms.txt" variant="ghost" prefetch={false}>
                Read llms.txt
              </ButtonLink>
            </div>
          </div>
        </section>

        <section className="border-b border-line-strong bg-prussian-deep">
          <div className="mx-auto grid max-w-[1240px] gap-8 px-5 py-16 lg:grid-cols-2">
            <Panel title="An agent can">
              <ul className="list-[square] space-y-2 pl-5">
                {CAN.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </Panel>
            <Panel title="An agent cannot">
              <ul className="list-[square] space-y-2 pl-5">
                {CANNOT.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </Panel>
            <p className="text-sm text-paper-dim lg:col-span-2">
              Limits of these rails: the daily cap counts native ETH only, not ERC-20 tokens; a validly signed key rotation applies at once;
              admin changes on other contracts get their wait from a <Link href="/docs/latch-controller" className="underline underline-offset-4">Latch controller</Link>{" "}
              (1 hour to 30 days), not from the account. Details in{" "}
              <Link href="/docs/recovery-and-limits" className="underline underline-offset-4">recovery and limits</Link>.
            </p>
          </div>
        </section>

        <section id="simulator" className="sheet scroll-mt-16 border-b border-line-strong">
          <div className="mx-auto max-w-[1240px] px-5 py-16 lg:py-20">
            <h2 className="display max-w-3xl text-4xl sm:text-5xl">Guardrail simulator</h2>
            <p className="mt-4 max-w-2xl text-paper-dim">
              Set a policy, pick what the agent tries, and see which rule of the account contract decides. The names in the result are the
              contract&rsquo;s own errors and events.
            </p>
            <div className="mt-10">
              <GuardrailSim />
            </div>
          </div>
        </section>

        <section id="mcp-setup" className="scroll-mt-16 border-b border-line-strong bg-prussian-deep">
          <div className="mx-auto max-w-[1240px] px-5 py-16 lg:py-20">
            <h2 className="display text-4xl sm:text-5xl">Connect the MCP server</h2>
            <p className="mt-4 max-w-2xl text-paper-dim">
              One public endpoint, streamable HTTP, stateless, no account and no key. Every tool is read-only: it reads the chain, the docs or
              computes a digest. Nothing it returns is signed, and it never sends a transaction.
            </p>
            <div className="mt-10">
              <McpSetup envUrl={process.env.NEXT_PUBLIC_APP_URL ?? ""} />
            </div>

            <h3 className="wide mt-16 text-2xl font-semibold">Tools</h3>
            <p className="mt-2 max-w-2xl text-paper-dim">
              {tools.length} tools. The docs tools search all {docsCount} docs pages. Copy a prompt into your agent to try one.
            </p>
            <div className="mt-6">
              <ToolCards tools={tools} />
            </div>
          </div>
        </section>

        <section className="sheet">
          <div className="mx-auto grid max-w-[1240px] gap-8 px-5 py-16 lg:grid-cols-2">
            <Panel title="llms.txt">
              <p className="text-paper-dim">
                A plain-text map of Latch for agents: what it is, the main URLs, the MCP endpoint and tools, every docs page and the deployed
                contract addresses from the deployment record.
              </p>
              <div className="mt-4 flex flex-wrap gap-3">
                <ButtonLink href="/llms.txt" size="sm" variant="line" prefetch={false}>
                  Open /llms.txt
                </ButtonLink>
              </div>
            </Panel>
            <Panel title="When the agent is done">
              <p className="text-paper-dim">
                The agent hands over a digest and its ten words. The key holder checks the words on a second screen and signs in the console or
                with latchkit; any wallet can relay the result.
              </p>
              <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm">
                <Link href="/docs/digests-and-fingerprints" className="underline underline-offset-4">
                  Digests and fingerprints
                </Link>
                <Link href="/docs/latchkit" className="underline underline-offset-4">
                  latchkit
                </Link>
                <Link href="/docs/mcp" className="underline underline-offset-4">
                  MCP reference
                </Link>
                <Link href="/status" className="underline underline-offset-4">
                  System status
                </Link>
              </div>
            </Panel>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
