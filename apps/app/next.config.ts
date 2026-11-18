import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Los paquetes del monorepo se publican como TypeScript fuente.
  transpilePackages: ["@chizpa/shared", "@chizpa/ui"],
  // La media se sirve desde R2; Vercel no optimiza imágenes (costo).
  images: { unoptimized: true },
};

export default nextConfig;
