import { describe, expect, it } from "vitest";
import { type AccessSubscription, evaluateAccess, shouldRedirectToNoSubscription } from "./access-state";

const NOW = new Date("2026-06-10T12:00:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

const subscription = (overrides: Partial<AccessSubscription>): AccessSubscription => ({
  status: "active",
  currentPeriodEnd: null,
  cancelAt: null,
  pastDueSince: null,
  ...overrides,
});

describe("evaluateAccess", () => {
  it("sin suscripción rige el plan de prueba: acceso completo", () => {
    expect(evaluateAccess(null, NOW)).toEqual({ level: "full", status: "none", endsAt: null });
  });

  it("un checkout sin completar no recorta el acceso", () => {
    expect(evaluateAccess(subscription({ status: "incomplete" }), NOW).level).toBe("full");
  });

  it.each(["active", "trialing"] as const)("%s tiene acceso completo", (status) => {
    expect(evaluateAccess(subscription({ status }), NOW)).toEqual({ level: "full", status, endsAt: null });
  });

  it("paused es solo lectura", () => {
    expect(evaluateAccess(subscription({ status: "paused" }), NOW)).toEqual({ level: "read_only", status: "paused", endsAt: null });
  });

  it("canceled es solo lectura y expone cuándo terminó el plan", () => {
    const end = daysAgo(2);
    expect(evaluateAccess(subscription({ status: "canceled", currentPeriodEnd: end }), NOW)).toEqual({ level: "read_only", status: "canceled", endsAt: end });
    const cancelAt = daysAgo(1);
    expect(evaluateAccess(subscription({ status: "canceled", currentPeriodEnd: end, cancelAt }), NOW).endsAt).toBe(cancelAt);
  });

  it("past_due mantiene el acceso durante los 3 días de gracia", () => {
    const access = evaluateAccess(subscription({ status: "past_due", pastDueSince: daysAgo(2) }), NOW);
    expect(access.level).toBe("full");
    expect(access.endsAt).toEqual(new Date(daysAgo(2).getTime() + 3 * 86_400_000));
  });

  it("past_due pasa a solo lectura al cumplirse la gracia", () => {
    expect(evaluateAccess(subscription({ status: "past_due", pastDueSince: daysAgo(3) }), NOW).level).toBe("read_only");
    expect(evaluateAccess(subscription({ status: "past_due", pastDueSince: daysAgo(10) }), NOW).level).toBe("read_only");
  });

  it("past_due sin fecha de inicio no se puede perdonar: solo lectura", () => {
    expect(evaluateAccess(subscription({ status: "past_due" }), NOW).level).toBe("read_only");
  });
});

describe("shouldRedirectToNoSubscription", () => {
  const readOnly = evaluateAccess(subscription({ status: "paused" }), NOW);
  const full = evaluateAccess(subscription({}), NOW);

  it("redirige a quien navega con acceso de solo lectura", () => {
    expect(shouldRedirectToNoSubscription(readOnly, { isStaff: false, impersonating: false })).toBe(true);
  });

  it("no redirige con acceso completo", () => {
    expect(shouldRedirectToNoSubscription(full, { isStaff: false, impersonating: false })).toBe(false);
  });

  it("no redirige al staff ni a quien impersona", () => {
    expect(shouldRedirectToNoSubscription(readOnly, { isStaff: true, impersonating: false })).toBe(false);
    expect(shouldRedirectToNoSubscription(readOnly, { isStaff: false, impersonating: true })).toBe(false);
  });
});
