import type Stripe from "stripe";
import { describe, expect, it } from "vitest";
import { invoicePeriodStart } from "./webhook";

const START = 1_790_000_000;
const invoice = (lines: unknown[]) => ({ lines: { data: lines } }) as unknown as Stripe.Invoice;
const line = (start: number, proration = false) => ({ period: { start, end: start + 100 }, parent: { subscription_item_details: { proration } } });

describe("invoicePeriodStart", () => {
  it("toma el inicio del periodo de la línea de plan", () => {
    expect(invoicePeriodStart(invoice([line(START)]))?.getTime()).toBe(START * 1000);
  });

  it("ignora las líneas de prorrateo", () => {
    expect(invoicePeriodStart(invoice([line(START - 50, true), line(START)]))?.getTime()).toBe(START * 1000);
  });

  it("devuelve null sin líneas o sin periodo", () => {
    expect(invoicePeriodStart(invoice([]))).toBeNull();
    expect(invoicePeriodStart({} as Stripe.Invoice)).toBeNull();
    expect(invoicePeriodStart(invoice([line(START, true)]))).toBeNull();
  });
});
