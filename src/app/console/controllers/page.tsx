import type { Metadata } from "next";
import { PageTitle } from "@/components/console-shell";
import { ControllersHome } from "@/components/locks/controllers-home";

export const metadata: Metadata = { title: "Controllers" };

export default function ControllersPage() {
  return (
    <>
      <PageTitle print="controller"
        title="Timelocked admin controllers"
        lede="Give a controller the owner, ProxyAdmin or admin role of your contract. Every change then needs your ML-DSA signature and waits in public, from one hour to thirty days, before anyone can run it."
      />
      <ControllersHome />
    </>
  );
}
