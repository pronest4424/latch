import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Plain dynamic routes (route handlers read the chain on every request); no Cache Components.
  cacheComponents: false,
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
