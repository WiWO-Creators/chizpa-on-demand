import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  // Los paquetes del monorepo se publican como TypeScript fuente.
  transpilePackages: [
    "@chizpa/shared",
    "@chizpa/ui",
    "@chizpa/db",
    "@chizpa/credits",
    "@chizpa/brand",
    "@chizpa/integrations",
    "@chizpa/observability",
    "@chizpa/publishing",
    "@chizpa/scrape",
  ],
  // La media se sirve desde R2; Vercel no optimiza imágenes (costo).
  images: { unoptimized: true },
};

export default withNextIntl(nextConfig);
