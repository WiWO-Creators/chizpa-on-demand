import { describe, expect, it } from "vitest";
import { addMonths, customTopupCredits, planAllotmentAt } from "./policy";

describe("customTopupCredits", () => {
  it("4 créditos por dólar en pasos de 5", () => {
    expect(customTopupCredits(10)).toBe(40);
    expect(customTopupCredits(100)).toBe(400);
  });

  it("rechaza montos fuera de rango o de paso", () => {
    expect(() => customTopupCredits(5)).toThrow(RangeError);
    expect(() => customTopupCredits(105)).toThrow(RangeError);
    expect(() => customTopupCredits(12)).toThrow(RangeError);
    expect(() => customTopupCredits(12.5)).toThrow(RangeError);
  });

  it("usa las reglas entregadas en vez de las por defecto", () => {
    const rules = { minUsd: 20, maxUsd: 500, stepUsd: 10, creditsPerUsd: 5 };
    expect(customTopupCredits(500, rules)).toBe(2500);
    expect(() => customTopupCredits(10, rules)).toThrow(RangeError);
    expect(() => customTopupCredits(25, rules)).toThrow(RangeError);
  });
});

describe("addMonths", () => {
  it("ajusta fin de mes", () => {
    expect(addMonths(new Date("2026-01-31T10:00:00Z"), 1).toISOString()).toBe("2026-02-28T10:00:00.000Z");
    expect(addMonths(new Date("2026-11-18T00:00:00Z"), 12).toISOString()).toBe("2027-11-18T00:00:00.000Z");
  });
});

describe("planAllotmentAt", () => {
  const start = new Date("2026-01-15T00:00:00Z");
  const yearEnd = new Date("2027-01-15T00:00:00Z");

  it("primer mes del periodo", () => {
    const allotment = planAllotmentAt(start, yearEnd, new Date("2026-01-20T00:00:00Z"), false);
    expect(allotment).toEqual({
      monthIndex: 0,
      startsAt: start,
      expiresAt: new Date("2026-02-15T00:00:00Z"),
    });
  });

  it("mes intermedio de un plan anual", () => {
    expect(planAllotmentAt(start, yearEnd, new Date("2026-07-15T00:00:00Z"), false)?.monthIndex).toBe(6);
  });

  it("rollover extiende un mes", () => {
    const allotment = planAllotmentAt(start, new Date("2026-02-15T00:00:00Z"), start, true);
    expect(allotment?.expiresAt).toEqual(new Date("2026-03-15T00:00:00Z"));
  });

  it("fuera del periodo devuelve null", () => {
    expect(planAllotmentAt(start, yearEnd, yearEnd, false)).toBeNull();
    expect(planAllotmentAt(start, yearEnd, new Date("2025-01-01T00:00:00Z"), false)).toBeNull();
  });
});
