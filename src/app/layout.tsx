import type { Metadata, Viewport } from "next";
import { Archivo, JetBrains_Mono } from "next/font/google";
import { BRAND } from "@/lib/brand";
import "./globals.css";

const archivo = Archivo({
  variable: "--font-archivo",
  subsets: ["latin"],
  axes: ["wdth"],
  display: "swap",
});

const mono = JetBrains_Mono({
  variable: "--font-jbmono",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(BRAND.domain),
  title: { default: `${BRAND.name}: post-quantum keys for Robinhood Chain`, template: `%s · ${BRAND.name}` },
  description:
    "Move admin and treasury keys on Robinhood Chain from ECDSA to NIST post-quantum signatures (ML-DSA, SLH-DSA): smart accounts, hybrid accounts, timelocked admin controllers and an authority inspector.",
  openGraph: { type: "website", siteName: BRAND.name },
  // Ownership proof for HEY Research Lab (heyresearch.xyz); also served as /.well-known/hey-research.txt.
  other: { "hey-research-verification": "_j1obxGveZAUS4pF3rgJZKQOmR2TOPgQ" },
};

export const viewport: Viewport = { themeColor: "#143a7b" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${archivo.variable} ${mono.variable}`}>
      <body className="min-h-dvh flex flex-col">{children}</body>
    </html>
  );
}
