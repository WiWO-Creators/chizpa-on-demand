/**
 * `canReceiveCredits` es puro; el otorgamiento corre contra Postgres real y se
 * omite si `TEST_DATABASE_URL` no está definida.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, schema, type Database } from "@chizpa/db";
import { grantDailyBonuses } from "./daily-bonus";
import { balanceOf } from "./ledger";
import { canReceiveCredits, grantDuePlanCredits } from "./plan-grants";

const start = new Date("2026-12-01T00:00:00Z");
const end = new Date("2027-01-01T00:00:00Z");
const base = { status: "active" as const, pausedAt: null, paidPeriodStart: start, currentPeriodStart: start };

describe("canReceiveCredits", () => {
  it("acepta un periodo pagado y sin pausa", () => {
    expect(canReceiveCredits(base)).toBe(true);
  });

  it("rechaza una suscripción pausada aunque el periodo esté pagado", () => {
    expect(canReceiveCredits({ ...base, pausedAt: new Date() })).toBe(false);
  });

  it("rechaza un periodo nuevo sin pagar (factura anulada por la pausa)", () => {
    expect(canReceiveCredits({ ...base, paidPeriodStart: new Date("2026-11-01T00:00:00Z") })).toBe(false);
    expect(canReceiveCredits({ ...base, paidPeriodStart: null })).toBe(false);
  });

  it("las pruebas no exigen pago", () => {
    expect(canReceiveCredits({ ...base, status: "trialing", paidPeriodStart: null })).toBe(true);
  });
});

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("créditos con pausa y periodo sin pagar", () => {
  let db: Database;
  const teams: string[] = [];
  const planId = crypto.randomUUID();
  const now = new Date("2026-12-10T00:05:00Z");

  /** Suscripción vigente con el estado de pago y pausa indicado. */
  async function team(options: { paidPeriodStart: Date | null; pausedAt?: Date }): Promise<string> {
    const id = crypto.randomUUID();
    await db.insert(schema.organization).values({ id, name: `Pausa ${id.slice(0, 8)}`, slug: `pausa-${id}` });
    await db.insert(schema.subscriptions).values({
      teamId: id,
      planId,
      cadence: "month",
      status: "active",
      stripeSubscriptionId: `sub_${id}`,
      currentPeriodStart: start,
      currentPeriodEnd: end,
      paidPeriodStart: options.paidPeriodStart,
      pausedAt: options.pausedAt ?? null,
    });
    teams.push(id);
    return id;
  }

  beforeAll(async () => {
    db = createDb(url, { max: 5 });
    await db.insert(schema.plans).values({
      id: planId,
      code: `pausa-${planId}`,
      tier: 9,
      name: "Pausa test",
      monthlyCredits: 10,
      dailyBonusCredits: 3,
      maxParallelJobs: 1,
    });
  });

  afterAll(async () => {
    for (const id of teams) await db.delete(schema.organization).where(eq(schema.organization.id, id));
    await db.delete(schema.plans).where(eq(schema.plans.id, planId));
    await db.$client.end();
  });

  it("solo el periodo pagado y sin pausa recibe plan y bonus diario, también si se repite la tarea", async () => {
    const paid = await team({ paidPeriodStart: start });
    const unpaid = await team({ paidPeriodStart: null });
    const stale = await team({ paidPeriodStart: new Date("2026-11-01T00:00:00Z") });
    const paused = await team({ paidPeriodStart: start, pausedAt: new Date("2026-12-05T00:00:00Z") });
    for (let run = 0; run < 2; run += 1) {
      await grantDuePlanCredits(db, now);
      await grantDailyBonuses(db, now);
    }
    expect((await balanceOf(db, paid)).availableHundredths).toBe(1300);
    for (const blocked of [unpaid, stale, paused]) expect((await balanceOf(db, blocked)).availableHundredths).toBe(0);
  });
});
