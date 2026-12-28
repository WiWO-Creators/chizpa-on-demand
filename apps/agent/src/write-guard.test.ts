import type { Database } from "@chizpa/db";
import type { AgentTokenClaims } from "@chizpa/shared";
import { describe, expect, it } from "vitest";
import { agentMutationNeedsWritableTeam, guardReadOnlyRequest, writableTeamChecker } from "./write-guard";

/** Cliente falso: cada consulta de suscripción resuelve a las filas dadas y cuenta las llamadas. */
function fakeDb(rows: unknown[]): Database & { calls: number } {
  const state = { calls: 0 };
  const chain = {
    from: () => chain,
    where: () => {
      state.calls += 1;
      return Promise.resolve(rows);
    },
  };
  return {
    select: () => chain,
    get calls() {
      return state.calls;
    },
  } as unknown as Database & { calls: number };
}

const canceled = [{ status: "canceled", currentPeriodStart: null, currentPeriodEnd: new Date("2026-01-01"), cancelAt: null, updatedAt: new Date("2026-01-01") }];
const active = [{ status: "active", currentPeriodStart: new Date(), currentPeriodEnd: null, cancelAt: null, updatedAt: new Date() }];
const claims = { sub: "u1", teamId: "t1", brandId: "b1" } as AgentTokenClaims;
const staffClaims = { ...claims, imp: true } as AgentTokenClaims;

describe("agentMutationNeedsWritableTeam", () => {
  it.each([
    ["POST", "/brands/b1/threads"],
    ["POST", "/threads/t1/messages"],
    ["POST", "/threads/t1/structured-input"],
    ["POST", "/threads/t1/actions"],
    ["POST", "/brands/b1/ideas"],
    ["POST", "/brands/b1/research"],
    ["POST", "/brands/b1/seo/articles/a1/write"],
    ["POST", "/brands/b1/ads/drafts/d1/launch"],
  ])("%s %s exige acceso completo", (method, url) => {
    expect(agentMutationNeedsWritableTeam(method, url)).toBe(true);
  });

  it.each([
    ["GET", "/brands/b1/threads"],
    ["GET", "/threads/t1/items?afterSeq=3"],
    ["POST", "/threads/t1/stop"],
    ["POST", "/threads/t1/resume"],
    ["POST", "/brands/b1/exports"],
    ["PATCH", "/threads/t1"],
    ["DELETE", "/threads/t1"],
  ])("%s %s sigue abierta", (method, url) => {
    expect(agentMutationNeedsWritableTeam(method, url)).toBe(false);
  });

  it("la query no abre una ruta cerrada", () => {
    expect(agentMutationNeedsWritableTeam("POST", "/threads/t1/messages?x=/stop")).toBe(true);
  });
});

describe("guardReadOnlyRequest", () => {
  it("rechaza iniciar un turno con el equipo cancelado", async () => {
    await expect(guardReadOnlyRequest(fakeDb(canceled), claims, "POST", "/threads/t1/messages")).rejects.toMatchObject({ code: "SUBSCRIPTION_READ_ONLY" });
  });

  it("deja pasar con el plan activo y a un equipo sin suscripción", async () => {
    await expect(guardReadOnlyRequest(fakeDb(active), claims, "POST", "/threads/t1/messages")).resolves.toBeUndefined();
    await expect(guardReadOnlyRequest(fakeDb([]), claims, "POST", "/threads/t1/messages")).resolves.toBeUndefined();
  });

  it("las lecturas y las rutas abiertas no consultan la DB", async () => {
    const db = fakeDb(canceled);
    await guardReadOnlyRequest(db, claims, "GET", "/brands/b1/threads");
    await guardReadOnlyRequest(db, claims, "POST", "/threads/t1/stop");
    expect(db.calls).toBe(0);
  });

  it("el staff que impersona nunca queda bloqueado", async () => {
    await expect(guardReadOnlyRequest(fakeDb(canceled), staffClaims, "POST", "/threads/t1/messages")).resolves.toBeUndefined();
  });
});

describe("writableTeamChecker", () => {
  it("consulta una sola vez por equipo y distingue acceso", async () => {
    const db = fakeDb(canceled);
    const canWrite = writableTeamChecker(db);
    expect(await canWrite("t1")).toBe(false);
    expect(await canWrite("t1")).toBe(false);
    expect(db.calls).toBe(1);
    expect(await writableTeamChecker(fakeDb(active))("t2")).toBe(true);
  });
});
