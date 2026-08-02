import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  output: "standalone",
  transpilePackages: ["@sucupira/ui"],
  turbopack: { root: path.resolve(process.cwd(), "../..") },
  allowedDevOrigins: ["127.0.0.1"],
};

export default nextConfig;
