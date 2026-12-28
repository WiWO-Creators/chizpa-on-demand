import { describe, expect, it } from "vitest";
import type { Database } from "@chizpa/db";
import { type AccessSubscription, assertTeamWritable, assertWritable, evaluateAccess } from "./access";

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

describe("assertWritable", () => {
  it("deja pasar con acceso completo", () => {
    expect(() => assertWritable(evaluateAccess(null, NOW))).not.toThrow();
  });

  it("rechaza con SUBSCRIPTION_READ_ONLY (402) e informa estado y fecha", () => {
    const end = daysAgo(2);
    const run = () => assertWritable(evaluateAccess(subscription({ status: "canceled", currentPeriodEnd: end }), NOW));
    expect(run).toThrowError(expect.objectContaining({ code: "SUBSCRIPTION_READ_ONLY", status: 402, details: { status: "canceled", endsAt: end.toISOString() } }));
  });
});

/** Cliente falso: `select().from().where()` resuelve a las filas dadas. */
function fakeDb(rows: unknown[]): Database {
  const chain = { from: () => chain, where: () => Promise.resolve(rows) };
  return { select: () => chain } as unknown as Database;
}

describe("assertTeamWritable", () => {
  it("equipo sin fila de suscripción sigue con acceso completo", async () => {
    await expect(assertTeamWritable(fakeDb([]), "team")).resolves.toBeUndefined();
  });

  it("equipo cancelado se rechaza", async () => {
    const row = { status: "canceled", currentPeriodStart: daysAgo(40), currentPeriodEnd: daysAgo(10), cancelAt: null, updatedAt: daysAgo(10) };
    await expect(assertTeamWritable(fakeDb([row]), "team")).rejects.toMatchObject({ code: "SUBSCRIPTION_READ_ONLY" });
  });

  it("equipo activo pasa", async () => {
    const row = { status: "active", currentPeriodStart: daysAgo(5), currentPeriodEnd: null, cancelAt: null, updatedAt: daysAgo(5) };
    await expect(assertTeamWritable(fakeDb([row]), "team")).resolves.toBeUndefined();
  });
});
