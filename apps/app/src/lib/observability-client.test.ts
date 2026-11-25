import { describe, expect, it } from "vitest";
import {
  clientErrorContext,
  clientErrorFrom,
  clientErrorSchema,
  clientIp,
  createRateLimiter,
  isAllowedOrigin,
  pathOnly,
} from "./observability-client";

describe("clientErrorSchema", () => {
  it("acepta un error mínimo y aplica la fuente por defecto", () => {
    const parsed = clientErrorSchema.parse({ message: "Algo falló" });
    expect(parsed.source).toBe("error-boundary");
  });

  it("rechaza vacíos, campos extra, fuentes desconocidas y textos enormes", () => {
    expect(clientErrorSchema.safeParse({ message: "  " }).success).toBe(false);
    expect(clientErrorSchema.safeParse({ message: "x", extra: 1 }).success).toBe(false);
    expect(clientErrorSchema.safeParse({ message: "x", source: "otra" }).success).toBe(false);
    expect(clientErrorSchema.safeParse({ message: "x".repeat(1_001) }).success).toBe(false);
    expect(clientErrorSchema.safeParse({ message: "x", stack: "y".repeat(8_001) }).success).toBe(false);
    expect(clientErrorSchema.safeParse({ message: "x", stack: "y".repeat(8_000), userAgent: "Mozilla" }).success).toBe(true);
    expect(clientErrorSchema.safeParse("texto").success).toBe(false);
  });
});

describe("clientErrorFrom / clientErrorContext", () => {
  it("arma un Error con nombre y stack del navegador", () => {
    const error = clientErrorFrom(clientErrorSchema.parse({ message: "m", name: "TypeError", stack: "TypeError: m\n at f (a.js:1:1)" }));
    expect(error.name).toBe("TypeError");
    expect(error.stack).toContain("at f");
  });

  it("deja solo la ruta de la URL y acota el user agent", () => {
    const input = clientErrorSchema.parse({ message: "m", url: "https://app.chizpa.com/workspace/1?token=secreto#x", digest: "d1" });
    const context = clientErrorContext(input, "u".repeat(500));
    expect(context.path).toBe("/workspace/1");
    expect(JSON.stringify(context)).not.toContain("secreto");
    expect((context.userAgent as string).length).toBe(200);
    expect(context.origin).toBe("browser");
  });

  it("pathOnly devuelve undefined sin URL", () => {
    expect(pathOnly(undefined)).toBeUndefined();
  });
});

describe("isAllowedOrigin", () => {
  it("acepta origen ausente o propio y rechaza ajenos", () => {
    const allowed = ["https://app.chizpa.com"];
    expect(isAllowedOrigin(null, allowed)).toBe(true);
    expect(isAllowedOrigin("https://app.chizpa.com", allowed)).toBe(true);
    expect(isAllowedOrigin("https://evil.example", allowed)).toBe(false);
  });
});

describe("createRateLimiter", () => {
  it("permite hasta el máximo por ventana y se reinicia después", () => {
    const limiter = createRateLimiter(3, 1_000);
    expect([1, 2, 3, 4].map(() => limiter.allow("ip", 0))).toEqual([true, true, true, false]);
    expect(limiter.allow("otra", 0)).toBe(true);
    expect(limiter.allow("ip", 1_001)).toBe(true);
  });
});

describe("clientIp", () => {
  it("toma el primer valor de x-forwarded-for", () => {
    expect(clientIp("1.2.3.4, 10.0.0.1")).toBe("1.2.3.4");
    expect(clientIp(null)).toBe("unknown");
  });
});
