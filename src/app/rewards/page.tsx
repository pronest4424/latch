import type { Metadata } from "next";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";
import { RewardsClaim } from "@/components/rewards/rewards-claim";

export const metadata: Metadata = {
  title: "Holder rewards",
  description: "Claim your share of Latch API revenue, week by week, as a LATCH holder.",
  alternates: { canonical: "/rewards" },
};

export default function RewardsPage() {
  return (
    <>
      <SiteHeader />
      <main id="main" className="sheet-quiet flex-1">
        <div className="mx-auto max-w-[1240px] px-5 py-12 lg:py-16">
          <RewardsClaim />
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
