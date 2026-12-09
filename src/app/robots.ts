import type { MetadataRoute } from "next";
import { BRAND } from "@/lib/brand";

export default function robots(): MetadataRoute.Robots {
  const site = (process.env.NEXT_PUBLIC_APP_URL ?? BRAND.domain).replace(/\/$/, "");
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/api/", "/status/account/", "/status/hybrid/", "/status/controller/"] }],
    sitemap: `${site}/sitemap.xml`,
    host: site,
  };
}
