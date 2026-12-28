import { describe, expect, it } from "vitest";
import { classifyPlanChange, planUpgradeCredits } from "./plan-change";

describe("classifyPlanChange", () => {
  it("sube de nivel = upgrade, baja de nivel = downgrade", () => {
    expect(classifyPlanChange({ tier: 1, cadence: "month" }, { tier: 2, cadence: "month" })).toBe("upgrade");
    expect(classifyPlanChange({ tier: 3, cadence: "year" }, { tier: 2, cadence: "year" })).toBe("downgrade");
  });

  it("mismo nivel: cadencia más larga sube, más corta baja", () => {
    expect(classifyPlanChange({ tier: 2, cadence: "month" }, { tier: 2, cadence: "year" })).toBe("upgrade");
    expect(classifyPlanChange({ tier: 2, cadence: "year" }, { tier: 2, cadence: "quarter" })).toBe("downgrade");
  });

  it("el nivel manda sobre la cadencia", () => {
    expect(classifyPlanChange({ tier: 3, cadence: "month" }, { tier: 2, cadence: "year" })).toBe("downgrade");
  });

  it("mismo plan y cadencia no es un cambio", () => {
    expect(classifyPlanChange({ tier: 2, cadence: "semester" }, { tier: 2, cadence: "semester" })).toBe("none");
  });
});

describe("planUpgradeCredits", () => {
  it("con periodo nuevo otorga el tramo completo", () => {
    expect(planUpgradeCredits({ previousMonthlyCredits: 100, nextMonthlyCredits: 400, periodReset: true })).toEqual({ kind: "allotment" });
  });

  it("en el mismo periodo otorga solo la diferencia", () => {
    expect(planUpgradeCredits({ previousMonthlyCredits: 100, nextMonthlyCredits: 400, periodReset: false })).toEqual({
      kind: "difference",
      credits: 300,
    });
  });

  it("sin diferencia positiva no otorga nada", () => {
    expect(planUpgradeCredits({ previousMonthlyCredits: 400, nextMonthlyCredits: 400, periodReset: false })).toEqual({ kind: "none" });
  });
});
