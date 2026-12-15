import { describe, expect, it } from "vitest";
import { DEFAULT_MAX_PAUSE_DAYS, resolveBillingSettings } from "./billing-settings";

describe("resolveBillingSettings", () => {
  it("sin variables usa la política por defecto", () => {
    expect(resolveBillingSettings({})).toEqual({
      topup: { minUsd: 10, maxUsd: 100, stepUsd: 5, creditsPerUsd: 4 },
      maxPauseDays: DEFAULT_MAX_PAUSE_DAYS,
    });
  });

  it("las variables sobrescriben mínimo, máximo, paso y pausa", () => {
    const settings = resolveBillingSettings({
      BILLING_TOPUP_MIN_USD: "20",
      BILLING_TOPUP_MAX_USD: "500",
      BILLING_TOPUP_STEP_USD: "10",
      BILLING_TOPUP_CREDITS_PER_USD: "3",
      BILLING_MAX_PAUSE_DAYS: "30",
    });
    expect(settings.topup).toEqual({ minUsd: 20, maxUsd: 500, stepUsd: 10, creditsPerUsd: 3 });
    expect(settings.maxPauseDays).toBe(30);
  });

  it("rechaza valores no enteros o no positivos", () => {
    expect(() => resolveBillingSettings({ BILLING_TOPUP_MIN_USD: "abc" })).toThrow(/BILLING_TOPUP_MIN_USD/);
    expect(() => resolveBillingSettings({ BILLING_MAX_PAUSE_DAYS: "0" })).toThrow(/BILLING_MAX_PAUSE_DAYS/);
    expect(() => resolveBillingSettings({ BILLING_TOPUP_STEP_USD: "2.5" })).toThrow(/BILLING_TOPUP_STEP_USD/);
  });

  it("rechaza rangos incoherentes", () => {
    expect(() => resolveBillingSettings({ BILLING_TOPUP_MIN_USD: "200" })).toThrow(/no puede superar/);
    expect(() => resolveBillingSettings({ BILLING_TOPUP_MIN_USD: "12" })).toThrow(/múltiplos/);
  });
});
