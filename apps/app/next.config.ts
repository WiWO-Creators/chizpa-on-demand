import { originOf, securityHeaders } from "@chizpa/shared/security-headers";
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
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders({
          frameAncestors: "'none'",
          // El navegador habla directo con el agente (SSE) y con R2 (subidas y descargas firmadas).
          connectOrigins: [originOf(process.env.AGENT_URL), originOf(process.env.S3_ENDPOINT), originOf(process.env.S3_PUBLIC_URL)],
          development: process.env.NODE_ENV !== "production",
          reportOnly: process.env.CSP_REPORT_ONLY === "true",
        }),
      },
    ];
  },
};

export default withNextIntl(nextConfig);
