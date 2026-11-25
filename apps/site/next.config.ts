import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Los paquetes del monorepo se publican como TypeScript fuente.
  transpilePackages: ["@chizpa/db", "@chizpa/observability"],
  images: { unoptimized: true },
};

export default nextConfig;
