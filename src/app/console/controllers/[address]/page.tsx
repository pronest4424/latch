import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getAddress, isAddress } from "viem";
import { PageTitle } from "@/components/console-shell";
import { ControllerDetail } from "@/components/locks/controller-detail";

export const metadata: Metadata = { title: "Controller" };

export default async function ControllerPage({ params, searchParams }: PageProps<"/console/controllers/[address]">) {
  const { address } = await params;
  const sp = await searchParams;
  if (!isAddress(address)) notFound();
  const network = sp.network === "mainnet" ? "mainnet" : sp.network === "testnet" ? "testnet" : undefined;
  return (
    <>
      <PageTitle title="Controller" />
      <ControllerDetail address={getAddress(address)} network={network} />
    </>
  );
}
