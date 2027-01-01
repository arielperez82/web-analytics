import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
  headers: () =>
    Promise.resolve([{ source: "/:path*", headers: [{ key: "Content-Security-Policy", value: "frame-ancestors 'none'" }] }]),
  transpilePackages: ["@web-analytics/ingest"],
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  ...(process.env.NEXT_DEV_INDICATORS === "0" ? { devIndicators: false as const } : {}),
};

export default config;
