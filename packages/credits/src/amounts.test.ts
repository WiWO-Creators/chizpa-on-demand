import { describe, expect, it } from "vitest";
import { fromHundredths, operationCost, toHundredths } from "./amounts";

describe("toHundredths", () => {
  it("convierte numeric de Postgres y números", () => {
    expect(toHundredths("1.67")).toBe(167);
    expect(toHundredths(2.75)).toBe(275);
    expect(toHundredths(0)).toBe(0);
  });

  it("rechaza negativos y no finitos", () => {
    expect(() => toHundredths(-1)).toThrow(RangeError);
    expect(() => toHundredths("abc")).toThrow(RangeError);
  });
});

describe("operationCost", () => {
  it("multiplica por unidades y redondea hacia arriba", () => {
    expect(operationCost("1.67", 3)).toBe(501);
    expect(operationCost("0.41", 7.5)).toBe(308);
    expect(operationCost("1.00")).toBe(100);
  });

  it("aplica el multiplicador de experimento", () => {
    expect(operationCost("1.00", 1, 2)).toBe(200);
  });

  it("costo 0 queda en 0", () => {
    expect(operationCost("0")).toBe(0);
  });

  it("rechaza unidades inválidas", () => {
    expect(() => operationCost("1", 0)).toThrow(RangeError);
    expect(() => operationCost("1", Number.NaN)).toThrow(RangeError);
  });

  it("fromHundredths es la inversa", () => {
    expect(fromHundredths(toHundredths("12.34"))).toBe(12.34);
  });
});
