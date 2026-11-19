/**
 * Sincronización del catálogo con un Stripe falso. La parte con base se omite
 * sin `TEST_DATABASE_URL`; solo se ejercita el dry-run para no tocar los ids
 * de precios que usan otras pruebas.
 */
import type Stripe from "stripe";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, type Database } from "@chizpa/db";
import { planLookupKey, recurringFor, syncCatalog, topupLookupKey } from "./catalog-sync";

describe("claves y cadencias", () => {
  it("incluye monto y moneda en las claves", () => {
    expect(planLookupKey("starter", "year", 39000, "usd")).toBe("chizpa_plan_starter_year_39000_usd");
    expect(topupLookupKey(110, 2500, "usd")).toBe("chizpa_topup_110_2500_usd");
  });

  it("traduce cadencias a intervalos de Stripe", () => {
    expect(recurringFor("semester")).toEqual({ interval: "month", interval_count: 6 });
    expect(recurringFor("year")).toEqual({ interval: "year", interval_count: 1 });
    expect(() => recurringFor("weekly")).toThrow();
  });
});

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("syncCatalog en dry-run", () => {
  let db: Database;

  beforeAll(() => {
    db = createDb(url ?? "");
  });
  afterAll(async () => {
    await db.$client.end();
  });

  it("enlaza lo existente, marca lo pendiente y no crea nada", async () => {
    const existingKey = topupLookupKey(110, 2500, "usd");
    const create = vi.fn();
    const stripe = {
      prices: {
        list: vi.fn(async ({ lookup_keys }: { lookup_keys: string[] }) => ({
          data: lookup_keys.includes(existingKey) ? [{ id: "price_existing", lookup_key: existingKey }] : [],
        })),
        create,
      },
      products: { create },
    } as unknown as Stripe;

    const actions = await syncCatalog({ db, stripe }, false);

    expect(actions.find((action) => action.lookupKey === existingKey)).toMatchObject({ result: "linked", priceId: "price_existing" });
    expect(actions.some((action) => action.kind === "plan" && action.result === "pending")).toBe(true);
    expect(actions.some((action) => action.lookupKey.includes("_trial_"))).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });
});
