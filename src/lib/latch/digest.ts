// Operation digests, exactly as docs/spec.md defines them. Shared by the site, the CLI and the MCP server.
import { encodeAbiParameters, keccak256, stringToBytes, toHex, type Address, type Hex } from "viem";
import { wordlist } from "@scure/bip39/wordlists/english.js";

export const CONTEXT = "latch/v1";
export const CONTEXT_BYTES = stringToBytes(CONTEXT);

export const TAG_ACCOUNT = keccak256(stringToBytes("latch.account.v1"));
export const TAG_CONTROLLER = keccak256(stringToBytes("latch.controller.v1"));
export const TAG_1271 = keccak256(stringToBytes("latch.erc1271.v1"));

export type Call = { target: Address; value: bigint; data: Hex };

export const ACTION = { QUEUE: 1, CANCEL: 2 } as const;
export type ControllerAction = (typeof ACTION)[keyof typeof ACTION];

const CALLS_ABI = [
  {
    type: "tuple[]",
    components: [
      { name: "target", type: "address" },
      { name: "value", type: "uint256" },
      { name: "data", type: "bytes" },
    ],
  },
] as const;

export function callsHash(calls: readonly Call[]): Hex {
  return keccak256(encodeAbiParameters(CALLS_ABI, [calls.map((c) => ({ ...c }))]));
}

export function accountDigest(p: {
  chainId: bigint | number;
  account: Address;
  nonce: bigint | number;
  deadline: bigint | number;
  calls: readonly Call[];
}): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" },
        { type: "uint256" },
        { type: "address" },
        { type: "uint256" },
        { type: "uint64" },
        { type: "bytes32" },
      ],
      [TAG_ACCOUNT, BigInt(p.chainId), p.account, BigInt(p.nonce), BigInt(p.deadline), callsHash(p.calls)],
    ),
  );
}

export function opId(p: { target: Address; value: bigint; data: Hex; salt: Hex }): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "uint256" }, { type: "bytes32" }, { type: "bytes32" }],
      [p.target, p.value, keccak256(p.data), p.salt],
    ),
  );
}

export function controllerDigest(p: {
  chainId: bigint | number;
  controller: Address;
  nonce: bigint | number;
  action: ControllerAction;
  opId: Hex;
}): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" },
        { type: "uint256" },
        { type: "address" },
        { type: "uint256" },
        { type: "uint8" },
        { type: "bytes32" },
      ],
      [TAG_CONTROLLER, BigInt(p.chainId), p.controller, BigInt(p.nonce), p.action, p.opId],
    ),
  );
}

export function erc1271Digest(p: { chainId: bigint | number; account: Address; hash: Hex }): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "uint256" }, { type: "address" }, { type: "bytes32" }],
      [TAG_1271, BigInt(p.chainId), p.account, p.hash],
    ),
  );
}

/** Ten BIP-39 words from the first 110 bits of a 32-byte digest, for comparing on two screens. */
export function fingerprint(digest: Hex | Uint8Array): string {
  const hex = typeof digest === "string" ? digest : toHex(digest);
  const clean = hex.replace(/^0x/, "");
  if (clean.length !== 64) throw new Error("fingerprint: expected a 32-byte digest");
  let bits = BigInt("0x" + clean) >> BigInt(256 - 110);
  const words: string[] = [];
  for (let i = 0; i < 10; i++) {
    words.unshift(wordlist[Number(bits & BigInt(2047))]);
    bits >>= BigInt(11);
  }
  return words.join(" ");
}
