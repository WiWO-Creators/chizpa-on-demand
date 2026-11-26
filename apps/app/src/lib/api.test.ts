import { AppError } from "@chizpa/shared";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const guard = vi.hoisted(() => ({ requireWritableForTarget: vi.fn() }));
const sessionMock = vi.hoisted(() => ({ requireApiSession: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("./session", () => sessionMock);
vi.mock("./billing/write-guard", () => guard);

const { authed } = await import("./api");

const session = { user: { id: "u1" }, session: {} };
const call = (method: string, path: string, params: Record<string, string>) =>
  authed<Record<string, string>>(async () => ({ done: true }))(new NextRequest(`http://localhost${path}`, { method }), { params: Promise.resolve(params) });

describe("authed y el candado de solo lectura", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    sessionMock.requireApiSession.mockResolvedValue(session);
  });

  it("una mutación sobre una marca consulta el candado con el recurso de la URL", async () => {
    guard.requireWritableForTarget.mockResolvedValue(undefined);
    const response = await call("POST", "/api/brands/b1/products", { brandId: "b1" });
    expect(response.status).toBe(200);
    expect(guard.requireWritableForTarget).toHaveBeenCalledWith(session, { kind: "brand", id: "b1" });
  });

  it("con el equipo en solo lectura responde 402 SUBSCRIPTION_READ_ONLY y no ejecuta la ruta", async () => {
    guard.requireWritableForTarget.mockRejectedValue(new AppError("SUBSCRIPTION_READ_ONLY", "Solo lectura"));
    const handler = vi.fn(async () => ({ done: true }));
    const response = await authed<Record<string, string>>(handler)(new NextRequest("http://localhost/api/brands/b1", { method: "DELETE" }), {
      params: Promise.resolve({ brandId: "b1" }),
    });
    expect(response.status).toBe(402);
    expect((await response.json()).error.code).toBe("SUBSCRIPTION_READ_ONLY");
    expect(handler).not.toHaveBeenCalled();
  });

  it("las lecturas no consultan el candado", async () => {
    await call("GET", "/api/brands/b1/products", { brandId: "b1" });
    expect(guard.requireWritableForTarget).not.toHaveBeenCalled();
  });

  it.each(["/api/teams/t1/billing/checkout", "/api/me/ui-state", "/api/agent/token"])("%s sigue abierta", async (path) => {
    const response = await call("POST", path, { teamId: "t1" });
    expect(response.status).toBe(200);
    expect(guard.requireWritableForTarget).not.toHaveBeenCalled();
  });
});
