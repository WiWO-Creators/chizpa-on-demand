import { securityHeaders } from "@chizpa/shared/security-headers";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Los paquetes del monorepo se publican como TypeScript fuente.
  transpilePackages: ["@chizpa/db", "@chizpa/observability", "@chizpa/shared"],
  images: { unoptimized: true },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders({
          frameAncestors: "'self'",
          // El sitio embebe el video de YouTube (sin cookies) en la portada.
          frameOrigins: ["https://www.youtube-nocookie.com"],
          development: process.env.NODE_ENV !== "production",
          reportOnly: process.env.CSP_REPORT_ONLY === "true",
        }),
      },
    ];
  },
};

export default nextConfig;
