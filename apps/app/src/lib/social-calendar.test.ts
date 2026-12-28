import { describe, expect, it } from "vitest";
import {
  addDays,
  dayKeyInZone,
  gridRange,
  monthGrid,
  parseDayKey,
  shiftMonth,
  timeInZone,
  weekDays,
  zonedIso,
} from "./social-calendar";

describe("social-calendar", () => {
  it("arma la grilla de seis semanas desde el lunes", () => {
    const grid = monthGrid({ year: 2026, month: 11 });
    expect(grid).toHaveLength(42);
    expect(grid[0]).toEqual({ key: "2026-10-26", day: 26, inMonth: false });
    expect(grid.find((day) => day.key === "2026-11-18")?.inMonth).toBe(true);
  });

  it("cruza meses y años", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftMonth({ year: 2026, month: 1 }, -1)).toEqual({
      year: 2025,
      month: 12,
    });
    expect(weekDays("2026-11-18")[0]).toBe("2026-11-16");
  });

  it("convierte entre la zona de la marca y UTC", () => {
    const iso = zonedIso(
      "2026-11-20",
      { hour: 6, minute: 0, period: "PM" },
      "America/Santiago",
    );
    expect(iso).toBe("2026-11-20T21:00:00.000Z");
    expect(timeInZone(iso, "America/Santiago")).toEqual({
      hour: 6,
      minute: 0,
      period: "PM",
    });
    expect(dayKeyInZone("2026-11-21T02:00:00Z", "America/Santiago")).toBe(
      "2026-11-20",
    );
    expect(
      timeInZone(
        zonedIso("2026-11-20", { hour: 12, minute: 5, period: "AM" }, "UTC"),
        "UTC",
      ),
    ).toEqual({ hour: 12, minute: 5, period: "AM" });
  });

  it("pide el rango completo de la grilla", () => {
    const range = gridRange({ year: 2026, month: 11 }, "UTC");
    expect(range).toEqual({
      from: "2026-10-26T00:00:00.000Z",
      to: "2026-12-07T00:00:00.000Z",
    });
  });

  it("rechaza claves mal formadas", () => {
    expect(() => parseDayKey("2026-1-1")).toThrow();
  });
});
