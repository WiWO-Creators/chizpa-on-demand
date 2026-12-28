/**
 * `dailyBonusWindow` es puro. `grantDailyBonuses` corre contra Postgres real y
 * se omite si `TEST_DATABASE_URL` no está definida.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, schema, type Database } from "@chizpa/db";
import { dailyBonusWindow, grantDailyBonuses } from "./daily-bonus";
import { balanceOf } from "./ledger";

describe("dailyBonusWindow", () => {
  it("usa el día UTC y vence a las 24 h", () => {
    const { ref, expiresAt } = dailyBonusWindow(new Date("2026-11-18T23:59:30Z"));
    expect(ref).toBe("daily:2026-11-18");
    expect(expiresAt.toISOString()).toBe("2026-11-19T00:00:00.000Z");
  });

  it("cambia de referencia al pasar la medianoche UTC", () => {
    expect(dailyBonusWindow(new Date("2026-12-31T00:05:00Z")).ref).toBe("daily:2026-12-31");
    expect(dailyBonusWindow(new Date("2027-01-01T00:05:00Z")).ref).toBe("daily:2027-01-01");
  });
});

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("grantDailyBonuses", () => {
  let db: Database;
  const teams: string[] = [];
  const planId = crypto.randomUUID();
  const now = new Date("2026-11-18T00:05:00Z");

  /** Crea un equipo con suscripción en el estado dado. */
  async function subscribedTeam(status: "active" | "canceled"): Promise<string> {
    const id = crypto.randomUUID();
    await db.insert(schema.organization).values({ id, name: `Bonus ${id.slice(0, 8)}`, slug: `bonus-${id}` });
    await db.insert(schema.subscriptions).values({ teamId: id, planId, cadence: "month", status });
    teams.push(id);
    return id;
  }

  beforeAll(async () => {
    db = createDb(url, { max: 5 });
    await db.insert(schema.plans).values({
      id: planId,
      code: `bonus-${planId}`,
      tier: 9,
      name: "Bonus test",
      monthlyCredits: 0,
      dailyBonusCredits: 4,
      maxParallelJobs: 1,
    });
  });

  afterAll(async () => {
    for (const id of teams) await db.delete(schema.organization).where(eq(schema.organization.id, id));
    await db.delete(schema.plans).where(eq(schema.plans.id, planId));
    await db.$client.end();
  });

  it("otorga el monto del plan una sola vez por día y solo a suscripciones vigentes", async () => {
    const active = await subscribedTeam("active");
    const canceled = await subscribedTeam("canceled");
    await grantDailyBonuses(db, now);
    await grantDailyBonuses(db, now);
    expect((await balanceOf(db, active)).availableHundredths).toBe(400);
    expect((await balanceOf(db, canceled)).availableHundredths).toBe(0);

    await grantDailyBonuses(db, new Date("2026-11-19T00:05:00Z"));
    expect((await balanceOf(db, active)).availableHundredths).toBe(800);
  });
});
