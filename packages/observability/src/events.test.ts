import { describe, expect, it } from "vitest";
import { computeFunnel } from "./queries";
import { isValidEventName, prepareEvent, PRODUCT_EVENTS } from "./events";

describe("isValidEventName", () => {
  it("acepta snake_case y puntos", () => {
    for (const name of Object.values(PRODUCT_EVENTS)) expect(isValidEventName(name)).toBe(true);
    expect(isValidEventName("billing.checkout_started")).toBe(true);
  });

  it("rechaza mayúsculas, espacios, vacío, símbolos y nombres largos", () => {
    for (const name of ["", "Signup", "sign up", "1abc", "a-b", "a..b", "a".repeat(65), "x;drop"]) expect(isValidEventName(name)).toBe(false);
    expect(isValidEventName(42)).toBe(false);
  });
});

describe("prepareEvent", () => {
  it("devuelve null con nombre inválido", () => {
    expect(prepareEvent("Bad Name", {}, {}, 2048)).toBeNull();
  });

  it("redacta PII sensible en las props y normaliza el contexto", () => {
    const event = prepareEvent("signup", { email: "a@b.cl", plan: "pro", password: "x" }, { userId: "u1" }, 2048)!;
    expect(event.props).toEqual({ email: "[redacted]", plan: "pro", password: "[redacted]" });
    expect(event).toMatchObject({ userId: "u1", teamId: null, brandId: null });
  });

  it("descarta props que superan el tamaño máximo", () => {
    const big = prepareEvent("signup", { a: "x".repeat(150), b: "y".repeat(150), c: "z".repeat(150) }, {}, 100)!;
    expect(big.props).toEqual({ _truncated: true });
  });
});

describe("computeFunnel", () => {
  const ev = (actor: string, name: string, ts: number) => ({ actor, name, ts });

  it("cuenta actores que completan los pasos en orden", () => {
    const rows = [
      ev("a", "signup", 1), ev("a", "brand_created", 2), ev("a", "checkout_started", 3),
      ev("b", "signup", 1), ev("b", "brand_created", 5),
      ev("c", "brand_created", 1), ev("c", "signup", 2), // fuera de orden: solo llega al primer paso
      ev("d", "signup", 1),
    ];
    const funnel = computeFunnel(rows, ["signup", "brand_created", "checkout_started"]);
    expect(funnel.map((s) => s.actors)).toEqual([4, 2, 1]);
    expect(funnel.map((s) => s.percentOfFirst)).toEqual([100, 50, 25]);
  });

  it("devuelve ceros sin eventos", () => {
    expect(computeFunnel([], ["a", "b"]).map((s) => s.actors)).toEqual([0, 0]);
  });
});
