import { describe, expect, it } from "vitest";
import { billingActions, canBilling, parseBillingAction, rolesFor } from "./permissions";

describe("permisos de cobro", () => {
  it("cambiar plan, cancelar, pausar y comprar son solo del dueño", () => {
    for (const action of ["checkout", "topup", "portal", "change-plan", "cancel", "reactivate", "pause", "resume"] as const) {
      expect(canBilling("owner", action)).toBe(true);
      expect(canBilling("admin", action)).toBe(false);
      expect(canBilling("member", action)).toBe(false);
    }
  });

  it("admin puede ver facturas y reintentar un pago, member no", () => {
    expect(rolesFor("view-invoices")).toEqual(["owner", "admin"]);
    expect(canBilling("admin", "retry-payment")).toBe(true);
    expect(canBilling("member", "retry-payment")).toBe(false);
    expect(canBilling("member", "view-invoices")).toBe(false);
  });

  it("toda acción tiene al menos un rol y el dueño siempre puede", () => {
    for (const action of billingActions) {
      expect(rolesFor(action).length).toBeGreaterThan(0);
      expect(canBilling("owner", action)).toBe(true);
    }
  });

  it("parseBillingAction rechaza acciones desconocidas", () => {
    expect(parseBillingAction("pause")).toBe("pause");
    expect(parseBillingAction("view-invoices")).toBe("view-invoices");
    expect(parseBillingAction("drop-table")).toBeNull();
  });
});
