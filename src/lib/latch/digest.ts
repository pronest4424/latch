// Operation digests, exactly as docs/spec.md defines them. Shared by the site, the CLI and the MCP server.
import { encodeAbiParameters, keccak256, stringToBytes, toHex, type Address, type Hex } from "viem";
import { wordlist } from "@scure/bip39/wordlists/english.js";

export const CONTEXT = "latch/v1";
export const CONTEXT_BYTES = stringToBytes(CONTEXT);

export const TAG_ACCOUNT = keccak256(stringToBytes("latch.account.v1"));
export const TAG_CONTROLLER = keccak256(stringToBytes("latch.controller.v1"));
export const TAG_1271 = keccak256(stringToBytes("latch.erc1271.v1"));
export const TAG_SAFE_GUARD = keccak256(stringToBytes("latch.safe.guard.v1"));
/** LatchControllerV2: the action byte of a break-glass pause (signed by the cold key). */
export const ACTION_BREAK_GLASS_PAUSE = 3;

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

/** LatchControllerV2 break-glass pause: what the cold key signs to pause `target` at break-glass nonce `nonce`. */
export function breakGlassDigest(p: { chainId: bigint | number; controller: Address; nonce: bigint | number; target: Address }): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" },
        { type: "uint256" },
        { type: "address" },
        { type: "uint256" },
        { type: "uint8" },
        { type: "address" },
      ],
      [TAG_CONTROLLER, BigInt(p.chainId), p.controller, BigInt(p.nonce), ACTION_BREAK_GLASS_PAUSE, p.target],
    ),
  );
}

/** A Safe (v1.3 / v1.4) transaction, as hashed by `Safe.getTransactionHash`. Gas fields default to 0. */
export type SafeTx = {
  to: Address;
  value: bigint;
  data: Hex;
  operation?: 0 | 1;
  safeTxGas?: bigint;
  baseGas?: bigint;
  gasPrice?: bigint;
  gasToken?: Address;
  refundReceiver?: Address;
  nonce: bigint | number;
};

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as Address;
const SAFE_DOMAIN_TYPEHASH = keccak256(stringToBytes("EIP712Domain(uint256 chainId,address verifyingContract)"));
const SAFE_TX_TYPEHASH = keccak256(
  stringToBytes(
    "SafeTx(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,uint256 nonce)",
  ),
);

/** The EIP-712 hash Safe v1.3 / v1.4 owners sign (`getTransactionHash`). */
export function safeTxHash(p: { chainId: bigint | number; safe: Address; tx: SafeTx }): Hex {
  const domain = keccak256(
    encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }, { type: "address" }], [SAFE_DOMAIN_TYPEHASH, BigInt(p.chainId), p.safe]),
  );
  const t = p.tx;
  const struct = keccak256(
    encodeAbiParameters(
      ["bytes32", "address", "uint256", "bytes32", "uint8", "uint256", "uint256", "uint256", "address", "address", "uint256"].map((type) => ({ type })),
      [
        SAFE_TX_TYPEHASH,
        t.to,
        t.value,
        keccak256(t.data),
        t.operation ?? 0,
        t.safeTxGas ?? BigInt(0),
        t.baseGas ?? BigInt(0),
        t.gasPrice ?? BigInt(0),
        t.gasToken ?? ZERO_ADDRESS,
        t.refundReceiver ?? ZERO_ADDRESS,
        BigInt(t.nonce),
      ],
    ),
  );
  return keccak256(`0x1901${domain.slice(2)}${struct.slice(2)}` as Hex);
}

/** LatchSafeGuard: what the guard's ML-DSA-44 key signs for one Safe transaction sent by `executor`. */
export function safeGuardDigest(p: {
  chainId: bigint | number;
  guard: Address;
  safe: Address;
  safeNonce: bigint | number;
  safeTxHash: Hex;
  executor: Address;
}): Hex {
  const inner = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "address" }], [p.safeTxHash, p.executor]));
  return keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" },
        { type: "uint256" },
        { type: "address" },
        { type: "address" },
        { type: "uint256" },
        { type: "bytes32" },
      ],
      [TAG_SAFE_GUARD, BigInt(p.chainId), p.guard, p.safe, BigInt(p.safeNonce), inner],
    ),
  );
}

/** The block to append to the Safe owners' signatures: abi.encode(mldsaSignature). */
export function safeGuardSuffix(mldsaSig: Hex): Hex {
  return encodeAbiParameters([{ type: "bytes" }], [mldsaSig]);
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
