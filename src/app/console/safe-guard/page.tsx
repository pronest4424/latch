import type { Metadata } from "next";
import { PageTitle } from "@/components/console-shell";
import { SafeGuardHome } from "@/components/locks/safe-guard";

export const metadata: Metadata = { title: "Safe guard" };

export default async function SafeGuardPage({ searchParams }: PageProps<"/console/safe-guard">) {
  const sp = await searchParams;
  const safe = typeof sp.safe === "string" ? sp.safe : "";
  const network = sp.network === "mainnet" ? "mainnet" : sp.network === "testnet" ? "testnet" : undefined;
  return (
    <>
      <PageTitle
        title="Safe guard"
        lede="Keep your Safe and its owners, and add a post-quantum key: with a Latch guard installed, every Safe transaction also needs an ML-DSA-44 co-signature, so the owners' ECDSA keys alone can no longer move anything."
      />
      <SafeGuardHome initialSafe={safe} network={network} />
    </>
  );
}
