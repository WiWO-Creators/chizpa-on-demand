import { describe, expect, it } from "vitest";
import {
  clientErrorContext,
  clientErrorFrom,
  clientErrorSchema,
  clientIp,
  createRateLimiter,
  isAllowedOrigin,
  pathOnly,
  readBodyLimited,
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

describe("createRateLimiter con tope de claves", () => {
  it("desaloja las más antiguas sin reiniciar los contadores recientes", () => {
    const limiter = createRateLimiter(1, 1_000, 3);
    limiter.allow("a", 0);
    limiter.allow("b", 1);
    limiter.allow("c", 2);
    expect(limiter.allow("c", 3)).toBe(false);
    limiter.allow("d", 4);
    expect(limiter.allow("c", 5)).toBe(false);
    expect(limiter.allow("a", 6)).toBe(true);
  });

  it("descarta primero las ventanas vencidas", () => {
    const limiter = createRateLimiter(1, 1_000, 2);
    limiter.allow("a", 0);
    limiter.allow("b", 900);
    limiter.allow("c", 1_100);
    expect(limiter.allow("b", 1_200)).toBe(false);
  });
});

describe("clientIp", () => {
  const headers = (init: Record<string, string>) => new Headers(init);

  it("prefiere la cabecera que fija la plataforma sobre x-forwarded-for", () => {
    expect(clientIp(headers({ "x-forwarded-for": "6.6.6.6, 1.2.3.4", "x-vercel-forwarded-for": "9.9.9.9" }))).toBe("9.9.9.9");
    expect(clientIp(headers({ "x-forwarded-for": "6.6.6.6", "x-real-ip": "8.8.8.8" }))).toBe("8.8.8.8");
    expect(clientIp(headers({ "x-forwarded-for": "6.6.6.6", "cf-connecting-ip": "5.5.5.5" }), { trustedHeader: "CF-Connecting-IP" })).toBe("5.5.5.5");
  });

  it("sin cabeceras de plataforma lee x-forwarded-for desde la derecha", () => {
    const forged = headers({ "x-forwarded-for": "6.6.6.6, 1.2.3.4" });
    expect(clientIp(forged)).toBe("1.2.3.4");
    expect(clientIp(headers({ "x-forwarded-for": "6.6.6.6, 1.2.3.4, 10.0.0.1" }), { trustedHops: 2 })).toBe("1.2.3.4");
    expect(clientIp(headers({}))).toBe("unknown");
  });
});

describe("readBodyLimited", () => {
  const post = (body: BodyInit) => new Request("http://local/x", { method: "POST", body, duplex: "half" } as RequestInit);

  it("lee el cuerpo dentro del tope", async () => {
    expect(await readBodyLimited(post('{"a":1}'), 100)).toBe('{"a":1}');
  });

  it("devuelve null y cancela cuando un stream sin content-length supera el tope", async () => {
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(40));
      },
    });
    expect(await readBodyLimited(post(stream), 100)).toBeNull();
    expect(pulled).toBeLessThan(10);
  });
});

describe("clientErrorContext", () => {
  it("marca el error como de la app browser", () => {
    expect(clientErrorContext(clientErrorSchema.parse({ message: "m" }), null).app).toBe("browser");
  });
});
