import { describe, expect, it } from "vitest";
import { agencySavings, currentStreak, heatmapLevel, workspaceLevel } from "./workspace-stats";

describe("estadísticas del Workspace", () => {
  it("sube de nivel en los umbrales", () => {
    expect(workspaceLevel(0).id).toBe("starter");
    expect(workspaceLevel(24).id).toBe("starter");
    expect(workspaceLevel(25).id).toBe("beginner");
    expect(workspaceLevel(374).id).toBe("advanced");
    expect(workspaceLevel(5_000).id).toBe("pro");
  });

  it("estima el ahorro con tarifas de agencia", () => {
    expect(agencySavings({ total: 3, video: 1 })).toEqual({ minutes: 120, usd: 90 });
    expect(agencySavings({ total: 0, video: 0 })).toEqual({ minutes: 0, usd: 0 });
  });

  it("asigna la intensidad del heatmap", () => {
    expect([0, 1, 2, 3, 5, 6, 9, 10, 40].map(heatmapLevel)).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4]);
  });

  it("cuenta la racha hasta hoy o ayer", () => {
    expect(currentStreak(["2026-11-17", "2026-11-18", "2026-11-19"], "2026-11-19")).toBe(3);
    expect(currentStreak(["2026-11-17", "2026-11-18"], "2026-11-19")).toBe(2);
    expect(currentStreak(["2026-11-16"], "2026-11-19")).toBe(0);
    expect(currentStreak(["2026-02-28", "2026-03-01"], "2026-03-01")).toBe(2);
    expect(currentStreak([], "2026-11-19")).toBe(0);
  });
});
