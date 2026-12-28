import { describe, expect, it } from "vitest";
import { type CalendarAutomationStatus, shouldShowCalendarAutomationBanner } from "./scheduled-tasks";

const DAY = 86_400_000;
const now = Date.parse("2026-11-19T12:00:00Z");
const at = (daysAgo: number) => new Date(now - daysAgo * DAY).toISOString();
const status = (overrides: Partial<CalendarAutomationStatus> = {}): CalendarAutomationStatus => ({
  firstScheduledAt: at(10),
  latestScheduledAt: at(2),
  hasScheduledPost: true,
  hasContentTask: false,
  ...overrides,
});

describe("aviso de automatización del calendario", () => {
  it("aparece si se programa a mano desde hace un día y no hay tarea", () => {
    expect(shouldShowCalendarAutomationBanner(status(), null, now)).toBe(true);
  });

  it("no aparece mientras carga, sin posts, con tarea o con el primer post reciente", () => {
    expect(shouldShowCalendarAutomationBanner(undefined, null, now)).toBe(false);
    expect(shouldShowCalendarAutomationBanner(status({ hasScheduledPost: false }), null, now)).toBe(false);
    expect(shouldShowCalendarAutomationBanner(status({ hasContentTask: true }), null, now)).toBe(false);
    expect(shouldShowCalendarAutomationBanner(status({ firstScheduledAt: at(0.5) }), null, now)).toBe(false);
  });

  it("descartado, vuelve tras una semana solo si se programó algo después", () => {
    expect(shouldShowCalendarAutomationBanner(status(), now - 3 * DAY, now)).toBe(false);
    expect(shouldShowCalendarAutomationBanner(status({ latestScheduledAt: at(2) }), now - 8 * DAY, now)).toBe(true);
    expect(shouldShowCalendarAutomationBanner(status({ latestScheduledAt: at(9) }), now - 8 * DAY, now)).toBe(false);
    expect(shouldShowCalendarAutomationBanner(status({ latestScheduledAt: at(0.5) }), now - 8 * DAY, now)).toBe(false);
    expect(shouldShowCalendarAutomationBanner(status({ latestScheduledAt: null }), now - 8 * DAY, now)).toBe(false);
  });
});
