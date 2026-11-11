import type { NextConfig } from "next";

// ORBIT's UI is a client-rendered operations console talking to the FastAPI backend
// (NEXT_PUBLIC_API_URL). Cache Components / partial prefetching target server-rendered
// data and are intentionally left off.
const nextConfig: NextConfig = {
  reactStrictMode: true,
  devIndicators: false,
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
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
