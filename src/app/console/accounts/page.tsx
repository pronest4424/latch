import type { Metadata } from "next";
import { Suspense } from "react";
import { PageTitle } from "@/components/console-shell";
import { AccountsHome } from "@/components/locks/accounts-home";

export const metadata: Metadata = { title: "Accounts" };

export default function AccountsPage() {
  return (
    <>
      <PageTitle print="account"
        title="Post-quantum accounts"
        lede="A smart account that only moves when your ML-DSA key signs, checked on-chain. Hold a treasury in it, or make it the owner of your contracts. Any wallet can relay its transactions; none can authorise them."
      />
      <Suspense>
        <AccountsHome />
      </Suspense>
    </>
  );
}
