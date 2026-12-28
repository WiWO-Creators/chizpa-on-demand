import { describe, expect, it } from "vitest";
import { REDACTED, redact, scrubText } from "./redact";

const opts = { redactEmail: true };

describe("redact", () => {
  it("enmascara claves sensibles a cualquier profundidad", () => {
    const out = redact(
      { user: { password: "x", apiKey: "k", nested: { Authorization: "Bearer abc", cookie: "c", ok: 1 } }, token: "t", secret_value: "s" },
      opts,
    ) as Record<string, any>;
    expect(out.user.password).toBe(REDACTED);
    expect(out.user.apiKey).toBe(REDACTED);
    expect(out.user.nested.Authorization).toBe(REDACTED);
    expect(out.user.nested.cookie).toBe(REDACTED);
    expect(out.user.nested.ok).toBe(1);
    expect(out.token).toBe(REDACTED);
    expect(out.secret_value).toBe(REDACTED);
  });

  it("enmascara email por clave y por valor, salvo que se desactive", () => {
    const input = { email: "a@b.cl", note: "escribe a ana@mail.com" };
    const on = redact(input, opts) as Record<string, string>;
    expect(on.email).toBe(REDACTED);
    expect(on.note).not.toContain("ana@mail.com");
    const off = redact(input, { redactEmail: false }) as Record<string, string>;
    expect(off.email).toBe("a@b.cl");
    expect(off.note).toContain("ana@mail.com");
  });

  it("resuelve ciclos, bigint, fechas y profundidad excesiva sin lanzar", () => {
    const a: Record<string, unknown> = { n: 1n, d: new Date("2026-01-01T00:00:00Z") };
    a.self = a;
    const out = redact(a, opts) as Record<string, unknown>;
    expect(out.self).toBe("[circular]");
    expect(out.n).toBe("1");
    expect(out.d).toBe("2026-01-01T00:00:00.000Z");
    const deep = redact({ a: { b: { c: { d: { e: { f: { g: 1 } } } } } } }, { ...opts, maxDepth: 3 });
    expect(JSON.stringify(deep)).toContain("[truncated]");
  });

  it("acota strings y arreglos", () => {
    const out = redact({ s: "x".repeat(5_000), list: Array.from({ length: 200 }, (_, i) => i) }, opts) as { s: string; list: number[] };
    expect(out.s.length).toBeLessThan(1_100);
    expect(out.list).toHaveLength(50);
  });
});

describe("scrubText", () => {
  it("limpia bearer, pares clave=valor y claves de proveedor", () => {
    const text = scrubText("fetch falló: Authorization: Bearer abcdefghijkl token=xyz123 password: hunter2 sk_live_abcdefghijkl1234", true);
    expect(text).not.toContain("abcdefghijkl ");
    expect(text).not.toContain("xyz123");
    expect(text).not.toContain("hunter2");
    expect(text).not.toContain("sk_live_abcdefghijkl1234");
    expect(text).toContain(REDACTED);
  });

  it("limpia claves con prefijo (access_token, client_secret, ...)", () => {
    const text = scrubText("access_token=aaa111 refresh_token: bbb222 id_token=ccc333 client_secret=ddd444 x-api-key=eee555", true);
    for (const secret of ["aaa111", "bbb222", "ccc333", "ddd444", "eee555"]) expect(text).not.toContain(secret);
    expect(text).toContain("access_token=" + REDACTED);
  });

  it("limpia claves de Anthropic/OpenAI, AWS y GitHub", () => {
    const text = scrubText(
      "a sk-ant-api03-abcdefghijklmnopqrstuvwx b sk-proj-abcdefghijklmnopqrstuvwx c AKIAABCDEFGHIJKLMNOP d ghp_abcdefghijklmnopqrstuvwx e ghs_abcdefghijklmnopqrstuvwx",
      true,
    );
    for (const secret of ["sk-ant-api03", "sk-proj", "AKIAABCDEFGHIJKLMNOP", "ghp_abc", "ghs_abc"]) expect(text).not.toContain(secret);
  });

  it("oculta credenciales dentro de URLs y conserva el host", () => {
    const text = scrubText("conexión a postgres://usuario:clave123@db.example.com:5432/app falló", true);
    expect(text).toBe(`conexión a postgres://${REDACTED}@db.example.com:5432/app falló`);
  });

  it("no sobre-redacta texto normal", () => {
    const normal = "Pasajeros: passenger=3 en https://example.com/a:b/c, task-management-system y risk-assessment-for-production-environment, AKIA corto, sk-corto";
    expect(scrubText(normal, true)).toBe(normal);
  });
});
