/** Orden de estados de factura: una entrega tardía de Stripe no debe retroceder el estado guardado. */
import { describe, expect, it } from "vitest";
import { invoiceStatusRank } from "./webhook";

describe("invoiceStatusRank", () => {
  it("open < uncollectible < void = paid", () => {
    expect(invoiceStatusRank("open")).toBeLessThan(invoiceStatusRank("uncollectible"));
    expect(invoiceStatusRank("uncollectible")).toBeLessThan(invoiceStatusRank("void"));
    expect(invoiceStatusRank("void")).toBe(invoiceStatusRank("paid"));
  });

  it("un estado desconocido no gana a ninguno conocido", () => {
    expect(invoiceStatusRank("draft")).toBe(0);
  });
});
