/**
 * Pruebas de integración contra Postgres real (podman local o CI). Se omiten si
 * `TEST_DATABASE_URL` no está definida.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, schema, type Database } from "@chizpa/db";
import { adjust, balanceOf, capture, expire, grant, reconcile, release, releaseStale, reserve } from "./ledger";

const url = process.env.TEST_DATABASE_URL;
const OPERATION = "test_ledger_operation";

describe.skipIf(!url)("ledger de créditos", () => {
  let db: Database;
  const teams: string[] = [];

  /** Crea un equipo aislado para cada prueba. */
  async function newTeam(): Promise<string> {
    const id = crypto.randomUUID();
    await db.insert(schema.organization).values({ id, name: `Ledger ${id.slice(0, 8)}`, slug: `ledger-${id}` });
    teams.push(id);
    return id;
  }

  beforeAll(async () => {
    db = createDb(url, { max: 10 });
    await db
      .insert(schema.creditCosts)
      .values({ operation: OPERATION, cost: "1.00", description: "Operación de prueba" })
      .onConflictDoNothing();
  });

  afterAll(async () => {
    for (const id of teams) await db.delete(schema.organization).where(eq(schema.organization.id, id));
    await db.delete(schema.creditCosts).where(eq(schema.creditCosts.operation, OPERATION));
    await db.$client.end();
  });

  it("grant es idempotente por ref", async () => {
    const teamId = await newTeam();
    const first = await grant(db, { teamId, source: "topup", amountHundredths: 1000, ref: "stripe:test:1" });
    const again = await grant(db, { teamId, source: "topup", amountHundredths: 1000, ref: "stripe:test:1" });
    expect(first.created).toBe(true);
    expect(again.created).toBe(false);
    expect((await balanceOf(db, teamId)).availableHundredths).toBe(1000);
    expect((await reconcile(db, teamId)).ok).toBe(true);
  });

  it("reserve → capture parcial devuelve la diferencia", async () => {
    const teamId = await newTeam();
    await grant(db, { teamId, source: "plan", amountHundredths: 500, ref: "plan:1" });
    const reservation = await reserve(db, { teamId, operation: OPERATION, units: 3, ref: "asset:a" });
    expect(reservation.amountHundredths).toBe(300);
    expect(await balanceOf(db, teamId)).toEqual({ availableHundredths: 200, reservedHundredths: 300 });

    const captured = await capture(db, reservation.id, 120);
    expect(captured.amountHundredths).toBe(120);
    expect(await balanceOf(db, teamId)).toEqual({ availableHundredths: 380, reservedHundredths: 0 });
    // Capturar dos veces no cambia nada.
    await capture(db, reservation.id);
    expect((await reconcile(db, teamId)).ok).toBe(true);
  });

  it("release devuelve todo y no se puede capturar después", async () => {
    const teamId = await newTeam();
    await grant(db, { teamId, source: "plan", amountHundredths: 200, ref: "plan:1" });
    const reservation = await reserve(db, { teamId, operation: OPERATION, ref: "asset:b" });
    await release(db, reservation.id);
    await release(db, reservation.id);
    expect(await balanceOf(db, teamId)).toEqual({ availableHundredths: 200, reservedHundredths: 0 });
    await expect(capture(db, reservation.id)).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await reconcile(db, teamId)).ok).toBe(true);
  });

  it("sin saldo lanza CREDITS_INSUFFICIENT", async () => {
    const teamId = await newTeam();
    await grant(db, { teamId, source: "plan", amountHundredths: 50, ref: "plan:1" });
    await expect(reserve(db, { teamId, operation: OPERATION, ref: "asset:c" })).rejects.toMatchObject({
      code: "CREDITS_INSUFFICIENT",
    });
  });

  it("reservas concurrentes nunca sobregiran el saldo", async () => {
    const teamId = await newTeam();
    await grant(db, { teamId, source: "plan", amountHundredths: 500, ref: "plan:1" });
    const attempts = await Promise.allSettled(
      Array.from({ length: 12 }, (_, index) => reserve(db, { teamId, operation: OPERATION, ref: `asset:p${index}` })),
    );
    expect(attempts.filter((item) => item.status === "fulfilled")).toHaveLength(5);
    expect(await balanceOf(db, teamId)).toEqual({ availableHundredths: 0, reservedHundredths: 500 });
    expect((await reconcile(db, teamId)).ok).toBe(true);
  });

  it("capture consume primero los grants que vencen antes", async () => {
    const teamId = await newTeam();
    const soon = new Date(Date.now() + 60_000);
    const later = new Date(Date.now() + 3_600_000);
    const { grant: late } = await grant(db, { teamId, source: "topup", amountHundredths: 300, ref: "late", expiresAt: later });
    const { grant: early } = await grant(db, { teamId, source: "plan", amountHundredths: 150, ref: "early", expiresAt: soon });
    const reservation = await reserve(db, { teamId, operation: OPERATION, units: 2, ref: "asset:fifo" });
    await capture(db, reservation.id);
    const rows = await db.select().from(schema.creditGrants).where(eq(schema.creditGrants.teamId, teamId));
    expect(rows.find((row) => row.id === early.id)?.remainingHundredths).toBe(0);
    expect(rows.find((row) => row.id === late.id)?.remainingHundredths).toBe(250);
  });

  it("expire vence el saldo libre y respeta lo reservado", async () => {
    const teamId = await newTeam();
    await grant(db, { teamId, source: "plan", amountHundredths: 300, ref: "old", expiresAt: new Date(Date.now() + 1000) });
    const reservation = await reserve(db, { teamId, operation: OPERATION, ref: "asset:exp" });
    const expired = await expire(db, new Date(Date.now() + 5000));
    expect(expired).toBeGreaterThanOrEqual(200);
    expect(await balanceOf(db, teamId)).toEqual({ availableHundredths: 0, reservedHundredths: 100 });
    await capture(db, reservation.id);
    expect(await balanceOf(db, teamId)).toEqual({ availableHundredths: 0, reservedHundredths: 0 });
    expect((await reconcile(db, teamId)).ok).toBe(true);
  });

  it("releaseStale libera reservas vencidas", async () => {
    const teamId = await newTeam();
    await grant(db, { teamId, source: "plan", amountHundredths: 100, ref: "plan:1" });
    await reserve(db, { teamId, operation: OPERATION, ref: "asset:stale", ttlMs: 1 });
    await releaseStale(db, new Date(Date.now() + 1000));
    expect(await balanceOf(db, teamId)).toEqual({ availableHundredths: 100, reservedHundredths: 0 });
  });

  it("adjust suma y descuenta con auditoría", async () => {
    const teamId = await newTeam();
    const staffId = crypto.randomUUID();
    await db.insert(schema.user).values({ id: staffId, name: "Staff", email: `${staffId}@test.chizpa.dev` });
    await adjust(db, { teamId, amountHundredths: 1000, reason: "Compensación", staffId });
    await adjust(db, { teamId, amountHundredths: -400, reason: "Corrección", staffId });
    expect((await balanceOf(db, teamId)).availableHundredths).toBe(600);
    await expect(adjust(db, { teamId, amountHundredths: -700, reason: "Exceso", staffId })).rejects.toMatchObject({
      code: "CREDITS_INSUFFICIENT",
    });
    await expect(adjust(db, { teamId, amountHundredths: 0, reason: "x", staffId })).rejects.toMatchObject({ code: "VALIDATION" });
    expect((await reconcile(db, teamId)).ok).toBe(true);
    await db.delete(schema.user).where(eq(schema.user.id, staffId));
  });
});
