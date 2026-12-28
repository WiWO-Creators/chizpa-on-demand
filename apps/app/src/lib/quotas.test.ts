import { describe, expect, it, vi } from "vitest";

vi.mock("./db", () => ({ db: {} }));
const { assertQuota, buildQuota, effectiveLimit } = await import("./quotas");

describe("effectiveLimit", () => {
  it("sin ajuste usa el plan", () => {
    expect(effectiveLimit(3, null)).toBe(3);
    expect(effectiveLimit(null, null)).toBeNull();
  });

  it("el ajuste del staff manda, incluso para bajar o dejar ilimitado", () => {
    expect(effectiveLimit(3, 10)).toBe(10);
    expect(effectiveLimit(null, 2)).toBe(2);
    expect(effectiveLimit(3, -1)).toBeNull();
    expect(effectiveLimit(3, 0)).toBe(0);
  });
});

describe("buildQuota", () => {
  it("permite mientras el uso esté bajo el límite", () => {
    expect(buildQuota(0, 1, "trial")).toEqual({ allowed: true, currentCount: 0, limit: 1, planName: "trial" });
  });

  it("bloquea al alcanzar el límite", () => {
    expect(buildQuota(1, 1, "trial").allowed).toBe(false);
    expect(buildQuota(5, 3, "starter").allowed).toBe(false);
  });

  it("límite null es ilimitado y se expone como -1", () => {
    expect(buildQuota(999, null, "agency")).toMatchObject({ allowed: true, limit: -1 });
  });
});

describe("assertQuota", () => {
  it("lanza QUOTA_EXCEEDED con el recurso en los detalles", () => {
    expect(() => assertQuota(buildQuota(1, 1, "trial"), "brands")).toThrowError(
      expect.objectContaining({ code: "QUOTA_EXCEEDED", details: expect.objectContaining({ resource: "brands" }) }),
    );
  });

  it("no lanza si hay cupo", () => {
    expect(() => assertQuota(buildQuota(0, 2, "trial"), "members")).not.toThrow();
  });
});
