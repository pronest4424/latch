"use client";
// One flow for every signed Latch action: show the ten words, unlock each key and sign the same digest, dry-run,
// then let the connected wallet relay (it pays gas, nothing else).
import { useCallback, useState, type ReactNode } from "react";
import type { Address, Hex } from "viem";
import type { NetworkName } from "@/lib/latch/chains";
import { explorer } from "@/lib/latch/chains";
import type { StoredKey } from "@/lib/client/store";
import { relay, useWallet } from "@/lib/client/wallet";
import { Note } from "@/components/ui";
import { UnlockSign } from "./unlock-sign";

export type PQRequest = {
  network: NetworkName;
  summary: string;
  digest: Hex;
  keys: StoredKey[];
  buildTx: (sigs: Hex[]) => { to: Address; data: Hex; value?: bigint };
  onDone?: (hash: Hex) => void;
};

type Phase =
  | { k: "idle" }
  | { k: "sign"; i: number; sigs: Hex[] }
  | { k: "relay" }
  | { k: "done"; hash: Hex }
  | { k: "error"; msg: string };

export function usePQAction() {
  const [req, setReq] = useState<PQRequest | null>(null);
  const [phase, setPhase] = useState<Phase>({ k: "idle" });
  const wallet = useWallet();

  const start = useCallback(
    (r: PQRequest) => {
      if (!wallet.account) {
        setPhase({ k: "error", msg: "Connect a wallet first (top right). It only relays the transaction and pays gas." });
        return;
      }
      if (!r.keys.length) {
        setPhase({ k: "error", msg: "The key for this contract is not in this browser. Import it on the Keys page." });
        return;
      }
      setReq(r);
      setPhase({ k: "sign", i: 0, sigs: [] });
    },
    [wallet.account],
  );

  async function signed(sig: Hex) {
    if (!req || phase.k !== "sign") return;
    const sigs = [...phase.sigs, sig];
    if (sigs.length < req.keys.length) return setPhase({ k: "sign", i: sigs.length, sigs });
    setPhase({ k: "relay" });
    try {
      const { hash } = await relay(req.network, req.buildTx(sigs));
      setPhase({ k: "done", hash });
      req.onDone?.(hash);
    } catch (e) {
      setPhase({ k: "error", msg: (e as Error).message.split("\n")[0] });
    }
  }

  const ui: ReactNode = (
    <>
      {req && phase.k === "sign" && (
        <UnlockSign
          key={phase.i}
          req={{ key: req.keys[phase.i], digest: req.digest, summary: `${req.summary}${req.keys.length > 1 ? ` (signature ${phase.i + 1} of ${req.keys.length})` : ""}` }}
          onSigned={signed}
          onCancel={() => setPhase({ k: "idle" })}
        />
      )}
      <div aria-live="polite" className="mt-3 empty:hidden">
        {phase.k === "relay" && <Note>Simulated without errors. Confirm in your wallet, then wait for the block…</Note>}
        {phase.k === "done" && req && (
          <Note tone="ok">
            Done.{" "}
            <a className="underline" href={explorer(req.network, "tx", phase.hash)} target="_blank" rel="noreferrer">
              View the transaction
            </a>
          </Note>
        )}
        {phase.k === "error" && <Note tone="error">{phase.msg}</Note>}
      </div>
    </>
  );

  return { start, ui, busy: phase.k === "sign" || phase.k === "relay", reset: () => setPhase({ k: "idle" }) };
}
