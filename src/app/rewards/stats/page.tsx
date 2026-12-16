import type { Metadata } from "next";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";
import { RewardsStats } from "@/components/rewards/rewards-stats";

export const metadata: Metadata = {
  title: "Rewards dashboard",
  description: "Latch API revenue, the amounts published to LATCH holders and what was claimed, with explorer links.",
  alternates: { canonical: "/rewards/stats" },
};

export default function RewardsStatsPage() {
  return (
    <>
      <SiteHeader />
      <main id="main" className="sheet-quiet flex-1">
        <div className="mx-auto max-w-[1240px] px-5 py-12 lg:py-16">
          <RewardsStats />
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
