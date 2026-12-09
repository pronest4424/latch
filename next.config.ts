import type { NextConfig } from "next";

// Front end on Vercel, API on Railway: with LATCH_BACKEND_URL set, every /api/* request goes to the backend, so the
// browser, MCP clients and the session cookie all stay on this one origin. Not applied on Railway itself.
const backend = process.env.RAILWAY_ENVIRONMENT_ID ? null : process.env.LATCH_BACKEND_URL?.trim().replace(/\/+$/, "") || null;

const nextConfig: NextConfig = {
  // Plain dynamic routes (route handlers read the chain on every request); no Cache Components.
  cacheComponents: false,
  poweredByHeader: false,
  async rewrites() {
    if (!backend) return [];
    return { beforeFiles: [{ source: "/api/:path*", destination: `${backend}/api/:path*` }], afterFiles: [], fallback: [] };
  },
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
