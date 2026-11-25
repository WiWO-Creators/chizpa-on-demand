import { describe, expect, it } from "vitest";
import { evaluateFlag, rolloutBucket } from "./flags";

const flag = (overrides: Partial<Parameters<typeof evaluateFlag>[1] & object> = {}) => ({
  enabled: true,
  rolloutPercent: 50,
  teamsAllowlist: [],
  ...overrides,
});

describe("rolloutBucket", () => {
  it("es determinista y está entre 0 y 99", () => {
    const bucket = rolloutBucket("nuevo-editor", "user-1");
    expect(rolloutBucket("nuevo-editor", "user-1")).toBe(bucket);
    expect(bucket).toBeGreaterThanOrEqual(0);
    expect(bucket).toBeLessThan(100);
  });

  it("reparte de forma aproximadamente uniforme", () => {
    const inside = Array.from({ length: 2_000 }, (_, i) => rolloutBucket("f", `u${i}`)).filter((b) => b < 30).length;
    expect(inside).toBeGreaterThan(500);
    expect(inside).toBeLessThan(700);
  });

  it("el mismo usuario cae en cubos distintos según el flag", () => {
    const buckets = new Set(Array.from({ length: 20 }, (_, i) => rolloutBucket(`flag-${i}`, "user-1")));
    expect(buckets.size).toBeGreaterThan(5);
  });
});

describe("evaluateFlag", () => {
  it("false si no existe o está apagado", () => {
    expect(evaluateFlag("f", null, { userId: "u" })).toBe(false);
    expect(evaluateFlag("f", flag({ enabled: false, rolloutPercent: 100 }), { userId: "u" })).toBe(false);
  });

  it("0 % y 100 % son absolutos", () => {
    expect(evaluateFlag("f", flag({ rolloutPercent: 0 }), { userId: "u" })).toBe(false);
    expect(evaluateFlag("f", flag({ rolloutPercent: 100 }), {})).toBe(true);
  });

  it("la lista de equipos fuerza el encendido, incluso con 0 %", () => {
    const f = flag({ rolloutPercent: 0, teamsAllowlist: ["team-1"] });
    expect(evaluateFlag("f", f, { userId: "u", teamId: "team-1" })).toBe(true);
    expect(evaluateFlag("f", f, { userId: "u", teamId: "team-2" })).toBe(false);
  });

  it("el porcentaje es estable por usuario y cae al equipo si no hay usuario", () => {
    const f = flag({ rolloutPercent: 50 });
    const first = evaluateFlag("f", f, { userId: "user-7" });
    for (let i = 0; i < 5; i++) expect(evaluateFlag("f", f, { userId: "user-7" })).toBe(first);
    expect(evaluateFlag("f", f, { teamId: "team-9" })).toBe(rolloutBucket("f", "team-9") < 50);
    expect(evaluateFlag("f", f, {})).toBe(false);
  });
});
