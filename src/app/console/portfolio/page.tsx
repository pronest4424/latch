import type { Metadata } from "next";
import { PageTitle } from "@/components/console-shell";
import { Portfolio } from "@/components/locks/portfolio";

export const metadata: Metadata = { title: "Portfolio" };

export default function PortfolioPage() {
  return (
    <>
      <PageTitle title="Portfolio" lede="Every account and controller tracked in this browser, read live from the chain: balances, limits and anything waiting to happen." />
      <Portfolio />
    </>
  );
}
