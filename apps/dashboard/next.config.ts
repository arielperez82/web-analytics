import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
  transpilePackages: ["@web-analytics/ingest"],
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  ...(process.env.NEXT_DEV_INDICATORS === "0" ? { devIndicators: false as const } : {}),
};

export default config;
