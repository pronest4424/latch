// Tells official Latch accounts apart from other holders, for the reward boost in snapshot.ts.
//
// A holder counts as a Latch account only if both hold:
//   - its code is the ERC-1167 minimal proxy of an official mainnet implementation (src/contracts/deployments.json
//     mainnet.implementations: LatchAccount, LatchHybridAccount or LatchZKAccount), and
//   - latchKind() returns the tag of that same implementation: keccak256("latch.account.v1"),
//     keccak256("latch.hybrid.v1") or keccak256("latch.zkaccount.v1").
// latchKind() alone proves nothing (any contract can return the tag); the proxy target is what ties it to our code.
import { keccak256, parseAbi, toHex, type Address, type Hex, type PublicClient } from "viem";
import deployments from "../../src/contracts/deployments.json";

const LATCH_KIND = parseAbi(["function latchKind() view returns (bytes32)"]);
const ERC1167 = /^0x363d3d373d3d3d363d73([0-9a-f]{40})5af43d82803e903d91602b57fd5bf3$/i;
const EIP7702 = /^0xef0100[0-9a-f]{40}$/i;

/** Implementation address (lowercase) -> name and the latchKind() its proxies must return. */
export const LATCH_IMPLS: ReadonlyMap<string, { name: string; kind: Hex }> = (() => {
  const impl = deployments.mainnet.implementations as Record<string, string>;
  const kinds: [string, string][] = [
    ["LatchAccount", "latch.account.v1"],
    ["LatchHybridAccount", "latch.hybrid.v1"],
    ["LatchZKAccount", "latch.zkaccount.v1"],
  ];
  const m = new Map<string, { name: string; kind: Hex }>();
  for (const [name, tag] of kinds) {
    if (!impl[name]) throw new Error(`deployments.json mainnet.implementations has no ${name}`);
    m.set(impl[name].toLowerCase(), { name, kind: keccak256(toHex(tag)) });
  }
  return m;
})();

/** hasCode: real contract code. eip7702: an EOA with an EIP-7702 delegation (code 0xef0100 + address), still a
 *  key-held account, so it is neither flagged for review nor a Latch account. latch: the implementation name. */
export type HolderKind = { hasCode: boolean; eip7702?: boolean; latch?: string };

/** Code and latchKind are read at the latest block (a non-archive RPC has nothing older); a proxy's code never
 *  changes, and an account deployed after the range at its counterfactual address is still a Latch account. */
export async function classifyHolder(client: PublicClient, holder: Address): Promise<HolderKind> {
  const code = await client.getCode({ address: holder });
  if (!code || code === "0x") return { hasCode: false };
  if (EIP7702.test(code)) return { hasCode: false, eip7702: true };
  const m = ERC1167.exec(code);
  const impl = m ? LATCH_IMPLS.get(`0x${m[1].toLowerCase()}`) : undefined;
  if (!impl) return { hasCode: true };
  try {
    const kind = await client.readContract({ address: holder, abi: LATCH_KIND, functionName: "latchKind" });
    return kind.toLowerCase() === impl.kind ? { hasCode: true, latch: impl.name } : { hasCode: true };
  } catch {
    return { hasCode: true };
  }
}
