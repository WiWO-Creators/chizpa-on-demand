import { evaluateAccess } from "@chizpa/credits";
import { describe, expect, it } from "vitest";
import { shouldRedirectToNoSubscription } from "./access-state";

const subscription = (status: "active" | "paused") => ({ status, currentPeriodEnd: null, cancelAt: null, pastDueSince: null });

describe("shouldRedirectToNoSubscription", () => {
  const readOnly = evaluateAccess(subscription("paused"));
  const full = evaluateAccess(subscription("active"));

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
