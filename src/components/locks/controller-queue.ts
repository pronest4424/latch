"use client";
// The one way the console queues a controller change: random salt, op id, digest at the current nonce, then the
// usual sign-and-relay flow (the main ML-DSA key signs, the connected wallet only relays).
import type { Address, Hex } from "viem";
import { ACTION, controllerDigest, opId as computeOpId } from "@/lib/latch/digest";
import { CHAINS, type NetworkName } from "@/lib/latch/chains";
import { controllerAbi, encodeControllerQueue } from "@/lib/latch/abi";
import type { StoredKey } from "@/lib/client/store";
import { publicClient } from "@/lib/client/wallet";
import { randomSalt } from "./create-form";
import type { PQRequest } from "./use-pq-action";

export async function queueChange(
  start: (r: PQRequest) => void,
  p: { network: NetworkName; controller: Address; key?: StoredKey; op: { target: Address; value: bigint; data: Hex }; summary: string; onDone?: () => void },
) {
  const salt = randomSalt();
  const id = computeOpId({ ...p.op, salt });
  const nonce = (await publicClient(p.network).readContract({ address: p.controller, abi: controllerAbi, functionName: "nonce" })) as bigint;
  const digest = controllerDigest({ chainId: CHAINS[p.network].id, controller: p.controller, nonce, action: ACTION.QUEUE, opId: id });
  start({
    network: p.network,
    summary: p.summary,
    digest,
    keys: p.key ? [p.key] : [],
    buildTx: ([sig]) => ({ to: p.controller, data: encodeControllerQueue(p.op.target, p.op.value, p.op.data, salt, sig) }),
    onDone: () => p.onDone?.(),
  });
}
