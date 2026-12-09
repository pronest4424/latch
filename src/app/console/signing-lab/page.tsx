import type { Metadata } from "next";
import { PageTitle } from "@/components/console-shell";
import { SigningLab } from "@/components/reference/signing-lab";

export const metadata: Metadata = { title: "Signing lab" };

export default function SigningLabPage() {
  return (
    <>
      <PageTitle print="seal"
        title="Signing lab"
        lede="Make a post-quantum key, sign a real Latch operation digest, then change one field or one bit and watch verification fail. Everything runs in this tab. The only network call is an optional read-only check against the deployed verifier."
      />
      <SigningLab />
    </>
  );
}
