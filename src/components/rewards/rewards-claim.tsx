"use client";
// Claim page: connect a wallet, see its amount for each published week, claim. The claim goes to the address in the
// proof, whoever sends it; the wallet only pays gas.
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { encodeFunctionData, formatUnits, isAddress, type Address, type Hex } from "viem";
import { latchMerkleDistributorAbi } from "@/contracts/abis";
import { Button, Input, Mark, Note, Panel } from "@/components/ui";
import { WalletButton } from "@/components/wallet-button";
import { relay, useWallet } from "@/lib/client/wallet";
import { explorer } from "@/lib/latch/chains";

type Row = { week: number; amount: string; proof: Hex[]; status: "claimable" | "claimed" | "not-published" | "swept" | "root-mismatch"; sweepAfter: number | null };
type Data = { account: Address; distributor: Address | null; rows: Row[] };

const usdg = (v: string) => Number(formatUnits(BigInt(v), 6)).toLocaleString("en-US", { maximumFractionDigits: 6 });

export function RewardsClaim() {
  const wallet = useWallet();
  const [addr, setAddr] = useState("");
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState<number | null>(null);
  const [done, setDone] = useState<Record<number, Hex>>({});

  const load = useCallback(async (a: string) => {
    setErr("");
    if (!isAddress(a)) return setData(null);
    const r = await fetch(`/api/rewards?account=${a}`);
    const j = await r.json();
    if (!r.ok) return setErr(j.error ?? "Could not read rewards.");
    setData(j);
  }, []);

  useEffect(() => {
    // Follows the connected wallet; the fetch sets state after it resolves.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (wallet.account) setAddr(wallet.account);
  }, [wallet.account]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(addr.trim());
  }, [addr, load]);

  async function claim(r: Row) {
    if (!data?.distributor) return;
    setBusy(r.week);
    setErr("");
    try {
      const { hash } = await relay("mainnet", {
        to: data.distributor,
        data: encodeFunctionData({ abi: latchMerkleDistributorAbi, functionName: "claim", args: [BigInt(r.week), data.account, BigInt(r.amount), r.proof] }),
      });
      setDone((d) => ({ ...d, [r.week]: hash }));
      await load(data.account);
    } catch (e) {
      setErr((e as Error).message.split("\n")[0]);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-8">
      <header className="max-w-3xl">
        <h1 className="wide text-4xl font-semibold">Holder rewards</h1>
        <p className="mt-3 text-paper-dim">
          A share of what the Latch API earns, paid in USDG to LATCH holders week by week, in proportion to the average balance held during the week.
          It depends on real API revenue: no amount, rate or schedule is promised. <Link className="underline" href="/rewards/stats">Dashboard</Link> ·{" "}
          <Link className="underline" href="/docs/holder-rewards">How it works</Link>
        </p>
      </header>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <Panel title="Your address">
          <div className="space-y-3 text-sm">
            {!wallet.account && (
              <div className="flex items-center gap-3">
                <WalletButton /> <span className="text-paper-dim">or paste any address to check it</span>
              </div>
            )}
            <Input value={addr} onChange={(e) => setAddr(e.target.value)} placeholder="0x…" className="font-mono text-sm" aria-label="Address" />
            <Note tone="info">
              The distributor is not audited. It only ever holds the weeks that were published, and unclaimed amounts go back to the public revenue wallet
              after the claim window.
            </Note>
          </div>
        </Panel>
        <Panel title="Weeks" note={data ? `${data.rows.length} with an amount` : undefined}>
          <div className="space-y-3 text-sm">
            {!data && <p className="text-paper-dim">Enter an address to see its rewards.</p>}
            {data && data.rows.length === 0 && <p className="text-paper-dim">No reward weeks for this address yet.</p>}
            {data && data.rows.length > 0 && (
              <ul className="divide-y divide-line">
                {data.rows.map((r) => (
                  <li key={r.week} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div>
                      <div className="font-semibold">Week {r.week}</div>
                      <div className="font-mono">{usdg(r.amount)} USDG</div>
                    </div>
                    <div className="flex items-center gap-2">
                      {r.status === "claimable" && (
                        <Button disabled={busy != null || !wallet.account} onClick={() => claim(r)}>
                          {busy === r.week ? "Claiming…" : "Claim"}
                        </Button>
                      )}
                      {r.status === "claimed" && <Mark tone="ok">claimed</Mark>}
                      {r.status === "not-published" && <Mark tone="muted">not on-chain yet</Mark>}
                      {r.status === "swept" && <Mark tone="muted">window closed</Mark>}
                      {r.status === "root-mismatch" && <Mark tone="critical">file does not match the chain</Mark>}
                      {done[r.week] && (
                        <a className="text-xs underline" href={explorer("mainnet", "tx", done[r.week])} target="_blank" rel="noreferrer">
                          transaction
                        </a>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {data?.rows.some((r) => r.status === "claimable") && !wallet.account && <Note tone="info">Connect a wallet to claim. Any wallet can send the claim; the USDG goes to this address.</Note>}
            {err && <Note tone="error">{err}</Note>}
          </div>
        </Panel>
      </div>
    </div>
  );
}
