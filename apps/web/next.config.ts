import type { NextConfig } from "next";

// ORBIT's UI is a client-rendered operations console talking to the FastAPI backend
// (NEXT_PUBLIC_API_URL, or the same-origin proxy below). Cache Components / partial prefetching target server-rendered
// data and are intentionally left off.
const nextConfig: NextConfig = {
  reactStrictMode: true,
  devIndicators: false,
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  // Optional same-origin proxy (used in GitHub Codespaces, where the browser can only reach the
  // forwarded web port): set ORBIT_API_PROXY=http://localhost:8000 and NEXT_PUBLIC_API_URL="".
  async rewrites() {
    const target = process.env.ORBIT_API_PROXY?.replace(/\/$/, "");
    if (!target) return [];
    return ["/api/:path*", "/docs", "/redoc", "/openapi.json"].map((source) => ({
      source, destination: `${target}${source}`,
    }));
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
