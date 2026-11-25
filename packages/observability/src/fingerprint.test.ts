import { describe, expect, it } from "vitest";
import { computeFingerprint, normalizeError, normalizeMessage, stackSignature } from "./fingerprint";

const stackA = `Error: boom
    at handler (/srv/app/.next/server/chunks/abc123def.js:10:5)
    at run (/srv/app/.next/server/chunks/ffee0011.js:99:1)
    at main (/srv/app/src/main.ts:3:9)
    at other (/srv/app/src/other.ts:1:1)`;

const stackB = `Error: boom
    at handler (/var/task/.next/server/chunks/999aaa111.js:77:12)
    at run (/var/task/.next/server/chunks/12ab34cd.js:5:5)
    at main (/var/task/src/main.ts:44:2)
    at different (/var/task/src/different.ts:8:8)`;

describe("normalizeMessage", () => {
  it("elimina ids, uuid, números, correos y textos entre comillas", () => {
    const a = normalizeMessage('Falló el post 123 de "Marca A" para ana@mail.com id 0198a4b2-1111-7222-8333-444455556666');
    const b = normalizeMessage('Falló el post 987 de "Otra" para beto@mail.com id 0198a4b2-9999-7222-8333-444455556666');
    expect(a).toBe(b);
  });

  it("conserva mensajes realmente distintos", () => {
    expect(normalizeMessage("timeout al llamar a Stripe")).not.toBe(normalizeMessage("timeout al llamar a Zernio"));
  });
});

describe("stackSignature", () => {
  it("ignora rutas absolutas, hashes de bundle, líneas y columnas", () => {
    expect(stackSignature(stackA)).toBe(stackSignature(stackB));
  });

  it("devuelve vacío sin stack", () => {
    expect(stackSignature(undefined)).toBe("");
  });
});

describe("computeFingerprint", () => {
  it("es estable entre ocurrencias con distintos ids y despliegues", () => {
    const a = computeFingerprint({ name: "Error", message: "Asset 41 no encontrado", stack: stackA });
    const b = computeFingerprint({ name: "Error", message: "Asset 9023 no encontrado", stack: stackB });
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
  });

  it("cambia con otro nombre, otro mensaje u otro punto de fallo", () => {
    const base = { name: "Error", message: "fallo", stack: stackA };
    const fp = computeFingerprint(base);
    expect(computeFingerprint({ ...base, name: "TypeError" })).not.toBe(fp);
    expect(computeFingerprint({ ...base, message: "otro fallo" })).not.toBe(fp);
    expect(computeFingerprint({ ...base, stack: stackA.replace("handler", "otherHandler") })).not.toBe(fp);
  });
});

describe("normalizeError", () => {
  it("acepta Error, string, objeto y valores raros", () => {
    expect(normalizeError(new RangeError("x")).name).toBe("RangeError");
    expect(normalizeError("texto")).toMatchObject({ name: "Error", message: "texto" });
    expect(normalizeError({ message: "m", name: "Custom" })).toMatchObject({ name: "Custom", message: "m" });
    expect(normalizeError(null)).toMatchObject({ name: "NonError", message: "null" });
    expect(normalizeError(undefined).message).toBe("undefined");
  });

  it("no lanza con objetos circulares y trunca el stack", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() => normalizeError(circular)).not.toThrow();
    const long = new Error("x");
    long.stack = "a".repeat(20_000);
    expect(normalizeError(long).stack!.length).toBeLessThan(8_100);
  });
});
