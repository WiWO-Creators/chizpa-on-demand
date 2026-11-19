import { describe, expect, it } from "vitest";
import { blockedWhileImpersonating } from "./impersonation-policy";

describe("blockedWhileImpersonating", () => {
  it("bloquea borrados salvo terminar la impersonación", () => {
    expect(blockedWhileImpersonating("DELETE", "/api/brands/b1")).toBe(true);
    expect(blockedWhileImpersonating("DELETE", "/api/assets/a1/share")).toBe(true);
    expect(blockedWhileImpersonating("DELETE", "/api/staff/impersonate")).toBe(false);
  });

  it("bloquea cobros y cambios de cuenta de Better Auth", () => {
    expect(blockedWhileImpersonating("POST", "/api/teams/t1/billing/topup")).toBe(true);
    expect(blockedWhileImpersonating("POST", "/api/auth/organization/remove-member")).toBe(true);
    expect(blockedWhileImpersonating("POST", "/api/auth/delete-user")).toBe(true);
  });

  it("permite el resto para reproducir lo que ve el usuario", () => {
    expect(blockedWhileImpersonating("GET", "/api/teams/t1/billing/catalog")).toBe(false);
    expect(blockedWhileImpersonating("POST", "/api/brands")).toBe(false);
    expect(blockedWhileImpersonating("PATCH", "/api/brands/b1")).toBe(false);
    expect(blockedWhileImpersonating("POST", "/api/auth/admin/stop-impersonating")).toBe(false);
  });
});
