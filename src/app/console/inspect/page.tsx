import type { Metadata } from "next";
import Link from "next/link";
import { PageTitle } from "@/components/console-shell";
import { InspectorForm } from "@/components/survey/inspector-form";
import { RecentInspections } from "@/components/survey/recent-inspections";
import { Panel } from "@/components/ui";

export const metadata: Metadata = { title: "Inspector" };

const READS: [string, string][] = [
  ["Bytecode", "Is it a wallet, a contract, or a wallet delegated with EIP-7702? How large is the code?"],
  ["Proxy slots", "The EIP-1967 implementation, admin and beacon slots: who can replace the code."],
  ["Owner and admin getters", "owner(), pendingOwner(), admin(), governance(), guardian(), pauser(), minter() and similar."],
  ["Roles", "AccessControl: who holds DEFAULT_ADMIN_ROLE, when the contract lists its members."],
  ["Safe owners", "For a Safe: every owner and the threshold. Each owner is still one ECDSA key."],
  ["Timelocks", "TimelockController delay, proposers and admins."],
  ["Latch kinds", "latchKind() marks a Latch account, hybrid account or controller: a post-quantum key."],
  ["Each key at the bottom", "Sent transactions (is the public key on-chain?) and balance."],
];

export default async function InspectPage({ searchParams }: PageProps<"/console/inspect">) {
  const sp = await searchParams;
  const address = typeof sp.address === "string" ? sp.address : "";
  const network = sp.network === "testnet" ? "testnet" : "mainnet";
  return (
    <>
      <PageTitle print="inspector"
        title="Inspector"
        lede="Follow who can change a contract on Robinhood Chain, down to the keys at the bottom, and see which of them a quantum computer could take."
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="space-y-6">
          <Panel title="Inspect an address">
            <InspectorForm key={address + network} initialAddress={address} initialNetwork={network} />
          </Panel>
          <Panel title="What we read">
            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
              {READS.map(([k, v]) => (
                <div key={k}>
                  <dt className="font-semibold">{k}</dt>
                  <dd className="text-sm text-paper-dim">{v}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-4 text-sm text-paper-dim">
              Read-only. We follow owners up to four levels and list at most 12 Safe owners and 10 role members. The report gets a permanent link you can
              share. The same check runs from the CLI: <code className="hex text-paper">latchkit inspect &lt;address&gt; --network mainnet</code>.
            </p>
          </Panel>
        </div>
        <div className="space-y-6">
          <Panel title="Recent inspections" note="Everyone's, newest first">
            <RecentInspections limit={12} />
          </Panel>
          <Panel title="Tracking a migration?">
            <p className="text-sm text-paper-dim">
              A workspace keeps the latest report, a migration plan and its status for one contract, private to this browser.
            </p>
            <Link href="/console/workspaces" className="mt-2 inline-block text-sm underline underline-offset-4">
              Open workspaces
            </Link>
          </Panel>
        </div>
      </div>
    </>
  );
}
