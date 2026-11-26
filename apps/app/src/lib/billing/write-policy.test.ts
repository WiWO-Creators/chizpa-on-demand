import { describe, expect, it } from "vitest";
import { mutationNeedsWritableTeam, writeTargetOf } from "./write-policy";

describe("mutationNeedsWritableTeam", () => {
  it.each(["POST", "PUT", "PATCH", "DELETE", "post"])("%s sobre una marca exige acceso completo", (method) => {
    expect(mutationNeedsWritableTeam(method, "/api/brands/b1/products")).toBe(true);
  });

  it.each(["GET", "HEAD", "OPTIONS"])("%s siempre queda abierto", (method) => {
    expect(mutationNeedsWritableTeam(method, "/api/brands/b1/products")).toBe(false);
  });

  it.each([
    "/api/teams/t1/billing/checkout",
    "/api/teams/t1/billing/portal",
    "/api/teams/t1/billing/topup",
    "/api/me",
    "/api/me/ui-state",
    "/api/auth/organization/accept-invitation",
    "/api/webhooks/stripe",
    "/api/staff/impersonate",
    "/api/staff/teams/t1/credits",
    "/api/agent/token",
    "/api/observability/client",
  ])("deja abierta %s para poder reactivar y operar la cuenta", (path) => {
    expect(mutationNeedsWritableTeam("POST", path)).toBe(false);
  });

  it("no abre rutas que solo se parecen a las exentas", () => {
    expect(mutationNeedsWritableTeam("POST", "/api/teams/t1/billingx")).toBe(true);
    expect(mutationNeedsWritableTeam("POST", "/api/members")).toBe(true);
    expect(mutationNeedsWritableTeam("POST", "/api/assets/a1/share")).toBe(true);
  });
});

describe("writeTargetOf", () => {
  it("prioriza equipo, luego marca, asset y upload", () => {
    expect(writeTargetOf({ teamId: "t", brandId: "b" })).toEqual({ kind: "team", id: "t" });
    expect(writeTargetOf({ brandId: "b", postId: "p" })).toEqual({ kind: "brand", id: "b" });
    expect(writeTargetOf({ assetId: "a" })).toEqual({ kind: "asset", id: "a" });
    expect(writeTargetOf({ uploadId: "u" })).toEqual({ kind: "upload", id: "u" });
  });

  it("devuelve null sin recurso reconocible o con valores vacíos", () => {
    expect(writeTargetOf({})).toBeNull();
    expect(writeTargetOf({ brandId: "" })).toBeNull();
    expect(writeTargetOf({ survey: "x" })).toBeNull();
  });
});
