"use client";
// Builds a list of calls for an account batch or a controller queue: ETH payments, ERC-20 transfers, any function by
// its signature, or raw calldata.
import { encodeFunctionData, erc20Abi, isAddress, isHex, parseAbiItem, parseEther, parseUnits, type AbiFunction, type Address, type Hex } from "viem";
import type { Call } from "@/lib/latch/digest";
import type { NetworkName } from "@/lib/latch/chains";
import { publicClient } from "@/lib/client/wallet";
import { Button, Input, Select, cx } from "@/components/ui";

export type Row = { kind: "eth" | "erc20" | "fn" | "raw"; target: string; value: string; token: string; amount: string; sig: string; args: string; data: string };

export const emptyRow = (kind: Row["kind"] = "eth"): Row => ({ kind, target: "", value: "", token: "", amount: "", sig: "", args: "", data: "0x" });

/** Splits "a, b, [c,d]" into top-level comma-separated args. */
function splitArgs(s: string) {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "[" || ch === "(") depth++;
    if (ch === "]" || ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function coerce(type: string, v: string): unknown {
  if (type.endsWith("]")) return JSON.parse(v.replace(/'/g, '"'));
  if (type.startsWith("uint") || type.startsWith("int")) return BigInt(v);
  if (type === "bool") return v === "true";
  return v;
}

export async function rowToCall(network: NetworkName, r: Row): Promise<Call> {
  switch (r.kind) {
    case "eth":
      if (!isAddress(r.target)) throw new Error("Payment: recipient is not an address");
      return { target: r.target as Address, value: parseEther(r.value || "0"), data: "0x" };
    case "erc20": {
      if (!isAddress(r.token) || !isAddress(r.target)) throw new Error("Token transfer: token and recipient must be addresses");
      const decimals = (await publicClient(network).readContract({ address: r.token as Address, abi: erc20Abi, functionName: "decimals" })) as number;
      return {
        target: r.token as Address,
        value: BigInt(0),
        data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [r.target as Address, parseUnits(r.amount || "0", decimals)] }),
      };
    }
    case "fn": {
      if (!isAddress(r.target)) throw new Error("Call: target is not an address");
      const sig = r.sig.trim().startsWith("function") ? r.sig.trim() : `function ${r.sig.trim()}`;
      const item = parseAbiItem(sig) as AbiFunction;
      const raw = splitArgs(r.args);
      if (raw.length !== item.inputs.length) throw new Error(`Call: ${item.name} takes ${item.inputs.length} argument(s), got ${raw.length}`);
      const args = item.inputs.map((inp, i) => coerce(inp.type, raw[i]));
      return { target: r.target as Address, value: parseEther(r.value || "0"), data: encodeFunctionData({ abi: [item], functionName: item.name, args }) };
    }
    case "raw":
      if (!isAddress(r.target)) throw new Error("Call: target is not an address");
      if (!isHex(r.data)) throw new Error("Call: data must be 0x-hex");
      return { target: r.target as Address, value: parseEther(r.value || "0"), data: r.data as Hex };
  }
}

export function CallRows({ rows, setRows, allowValue = true }: { rows: Row[]; setRows: (r: Row[]) => void; allowValue?: boolean }) {
  const set = (i: number, patch: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="space-y-4">
      {rows.map((r, i) => (
        <fieldset key={i} className="border border-line p-3">
          <legend className="px-1 text-sm text-paper-dim">Call {i + 1}</legend>
          <div className="grid gap-2 sm:grid-cols-[11rem_minmax(0,1fr)]">
            <label className="sr-only" htmlFor={`kind-${i}`}>
              Kind of call
            </label>
            <Select id={`kind-${i}`} value={r.kind} onChange={(e) => set(i, { kind: e.target.value as Row["kind"] })}>
              {allowValue && <option value="eth">Send ETH</option>}
              <option value="erc20">Send a token</option>
              <option value="fn">Call a function</option>
              <option value="raw">Raw calldata</option>
            </Select>
            <Input
              aria-label={r.kind === "eth" || r.kind === "erc20" ? "Recipient address" : "Contract address"}
              placeholder={r.kind === "eth" || r.kind === "erc20" ? "Recipient 0x…" : "Contract 0x…"}
              value={r.target}
              onChange={(e) => set(i, { target: e.target.value })}
              className={cx("font-mono text-sm", r.target && !isAddress(r.target) && "border-signal")}
            />
          </div>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {r.kind === "erc20" && (
              <>
                <Input aria-label="Token address" placeholder="Token 0x…" value={r.token} onChange={(e) => set(i, { token: e.target.value })} className="font-mono text-sm" />
                <Input aria-label="Token amount" placeholder="Amount, e.g. 250.5" inputMode="decimal" value={r.amount} onChange={(e) => set(i, { amount: e.target.value })} />
              </>
            )}
            {r.kind === "fn" && (
              <>
                <Input aria-label="Function signature" placeholder="transferOwnership(address newOwner)" value={r.sig} onChange={(e) => set(i, { sig: e.target.value })} className="font-mono text-sm" />
                <Input aria-label="Arguments" placeholder="Arguments, comma-separated" value={r.args} onChange={(e) => set(i, { args: e.target.value })} className="font-mono text-sm" />
              </>
            )}
            {r.kind === "raw" && (
              <Input aria-label="Calldata" placeholder="0x…" value={r.data} onChange={(e) => set(i, { data: e.target.value })} className="font-mono text-sm sm:col-span-2" />
            )}
            {allowValue && r.kind !== "erc20" && (
              <Input aria-label="ETH value" placeholder="ETH, e.g. 0.1" inputMode="decimal" value={r.value} onChange={(e) => set(i, { value: e.target.value })} />
            )}
          </div>
          {rows.length > 1 && (
            <Button type="button" size="sm" variant="ghost" className="mt-2" onClick={() => setRows(rows.filter((_, j) => j !== i))}>
              Remove call {i + 1}
            </Button>
          )}
        </fieldset>
      ))}
      <Button type="button" size="sm" variant="line" onClick={() => setRows([...rows, emptyRow(allowValue ? "eth" : "fn")])}>
        Add a call
      </Button>
    </div>
  );
}
