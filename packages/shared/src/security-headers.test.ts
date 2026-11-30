import { describe, expect, it } from "vitest";
import { buildCsp, originOf, securityHeaders } from "./security-headers";

const header = (headers: ReturnType<typeof securityHeaders>, key: string) => headers.find((item) => item.key === key)?.value;

describe("originOf", () => {
  it("devuelve solo el origen", () => {
    expect(originOf("https://agent.chizpa.com/v1/x?y=1")).toBe("https://agent.chizpa.com");
    expect(originOf("http://localhost:4000")).toBe("http://localhost:4000");
  });

  it("ignora valores vacíos o inválidos", () => {
    expect(originOf(undefined)).toBeUndefined();
    expect(originOf("")).toBeUndefined();
    expect(originOf("no es una url")).toBeUndefined();
  });
});

describe("buildCsp", () => {
  const csp = buildCsp({ frameAncestors: "'none'", connectOrigins: ["https://agent.chizpa.com", undefined, "https://r2.chizpa.com"] });

  it("permite Stripe, imágenes https y los orígenes de conexión dados", () => {
    expect(csp).toContain("script-src 'self' 'unsafe-inline' https://js.stripe.com");
    expect(csp).toContain("img-src 'self' data: blob: https:");
    expect(csp).toMatch(/connect-src 'self' [^;]*https:\/\/agent\.chizpa\.com [^;]*https:\/\/r2\.chizpa\.com/);
    expect(csp).toMatch(/frame-src [^;]*https:\/\/checkout\.stripe\.com/);
  });

  it("cierra objetos, base y frames ajenos", () => {
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("upgrade-insecure-requests");
  });

  it("no usa unsafe-eval en producción", () => {
    expect(csp).not.toContain("unsafe-eval");
  });

  it("en desarrollo permite eval y websockets pero no fuerza https", () => {
    const dev = buildCsp({ frameAncestors: "'none'", development: true });
    expect(dev).toContain("'unsafe-eval'");
    expect(dev).toContain("ws:");
    expect(dev).not.toContain("upgrade-insecure-requests");
  });

  it("agrega los frames extra (YouTube del sitio)", () => {
    expect(buildCsp({ frameAncestors: "'self'", frameOrigins: ["https://www.youtube-nocookie.com"] })).toMatch(
      /frame-src [^;]*https:\/\/www\.youtube-nocookie\.com/,
    );
  });
});

describe("securityHeaders", () => {
  it("incluye todas las cabeceras requeridas", () => {
    const headers = securityHeaders({ frameAncestors: "'none'" });
    expect(header(headers, "Content-Security-Policy")).toContain("default-src 'self'");
    expect(header(headers, "Strict-Transport-Security")).toMatch(/^max-age=\d+; includeSubDomains$/);
    expect(header(headers, "X-Frame-Options")).toBe("DENY");
    expect(header(headers, "X-Content-Type-Options")).toBe("nosniff");
    expect(header(headers, "Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(header(headers, "Permissions-Policy")).toContain("camera=()");
  });

  it("X-Frame-Options sigue a frame-ancestors", () => {
    expect(header(securityHeaders({ frameAncestors: "'self'" }), "X-Frame-Options")).toBe("SAMEORIGIN");
  });

  it("reportOnly cambia solo el nombre de la CSP", () => {
    const headers = securityHeaders({ frameAncestors: "'none'", reportOnly: true });
    expect(header(headers, "Content-Security-Policy")).toBeUndefined();
    expect(header(headers, "Content-Security-Policy-Report-Only")).toContain("default-src 'self'");
  });
});
