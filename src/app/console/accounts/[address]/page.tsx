import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getAddress, isAddress } from "viem";
import { PageTitle } from "@/components/console-shell";
import { AccountDetail } from "@/components/locks/account-detail";

export const metadata: Metadata = { title: "Account" };

export default async function AccountPage({ params, searchParams }: PageProps<"/console/accounts/[address]">) {
  const { address } = await params;
  const sp = await searchParams;
  if (!isAddress(address)) notFound();
  const network = sp.network === "mainnet" ? "mainnet" : sp.network === "testnet" ? "testnet" : undefined;
  return (
    <>
      <PageTitle title="Account" />
      <AccountDetail address={getAddress(address)} network={network as "mainnet" | "testnet"} />
    </>
  );
}
