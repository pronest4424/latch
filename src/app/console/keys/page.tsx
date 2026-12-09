import type { Metadata } from "next";
import { PageTitle } from "@/components/console-shell";
import { KeysManager } from "@/components/locks/keys-manager";

export const metadata: Metadata = { title: "Keys" };

export default function KeysPage() {
  return (
    <>
      <PageTitle print="key"
        title="Keys"
        lede="Post-quantum keys kept in this browser, encrypted with your password. They never leave this device unless you download a backup. The same files open in the latchkit CLI."
      />
      <KeysManager />
    </>
  );
}
