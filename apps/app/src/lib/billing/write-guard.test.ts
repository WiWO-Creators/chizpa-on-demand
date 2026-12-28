import { AppError } from "@chizpa/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

const credits = vi.hoisted(() => ({ assertTeamWritable: vi.fn() }));
const rows = vi.hoisted(() => ({ value: [] as unknown[] }));

vi.mock("server-only", () => ({}));
vi.mock("@chizpa/credits", () => credits);
vi.mock("../staff", () => ({
  isStaffSession: (session: { user: { role: string }; session: { impersonatedBy: string | null } }) => session.user.role === "admin" && !session.session.impersonatedBy,
}));
vi.mock("../db", () => {
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "from", "innerJoin", "where"]) chain[method] = () => chain;
  chain.limit = () => Promise.resolve(rows.value);
  return { db: chain };
});

const { requireWritableForTarget, requireWritableTeam } = await import("./write-guard");

const member = { user: { id: "u1", role: "user" }, session: { impersonatedBy: null } } as never;
const staff = { user: { id: "s1", role: "admin" }, session: { impersonatedBy: null } } as never;
const impersonating = { user: { id: "u1", role: "user" }, session: { impersonatedBy: "s1" } } as never;
const BRAND = "6f1c2d3e-4a5b-4c6d-8e7f-0a1b2c3d4e5f";

describe("requireWritableTeam", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    rows.value = [];
  });

  it("consulta el candado del equipo para un miembro", async () => {
    await requireWritableTeam(member, "t1");
    expect(credits.assertTeamWritable).toHaveBeenCalledWith(expect.anything(), "t1");
  });

  it("propaga SUBSCRIPTION_READ_ONLY", async () => {
    credits.assertTeamWritable.mockRejectedValue(new AppError("SUBSCRIPTION_READ_ONLY", "x"));
    await expect(requireWritableTeam(member, "t1")).rejects.toMatchObject({ code: "SUBSCRIPTION_READ_ONLY" });
  });

  it("el staff y quien impersona nunca quedan bloqueados", async () => {
    await requireWritableTeam(staff, "t1");
    await requireWritableTeam(impersonating, "t1");
    expect(credits.assertTeamWritable).not.toHaveBeenCalled();
  });
});

describe("requireWritableForTarget", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    rows.value = [];
  });

  it("sin recurso reconocible no consulta nada", async () => {
    await requireWritableForTarget(member, null);
    expect(credits.assertTeamWritable).not.toHaveBeenCalled();
  });

  it("deduce el equipo de la marca y aplica el candado", async () => {
    rows.value = [{ teamId: "t9" }];
    await requireWritableForTarget(member, { kind: "brand", id: BRAND });
    expect(credits.assertTeamWritable).toHaveBeenCalledWith(expect.anything(), "t9");
  });

  it("si la persona no es miembro no revela el estado del plan", async () => {
    await requireWritableForTarget(member, { kind: "brand", id: BRAND });
    expect(credits.assertTeamWritable).not.toHaveBeenCalled();
  });

  it("un id que no es UUID se deja pasar para que la ruta responda NOT_FOUND", async () => {
    rows.value = [{ teamId: "t9" }];
    await requireWritableForTarget(member, { kind: "asset", id: "no-uuid" });
    expect(credits.assertTeamWritable).not.toHaveBeenCalled();
  });

  it("el staff no consulta nada", async () => {
    rows.value = [{ teamId: "t9" }];
    await requireWritableForTarget(staff, { kind: "brand", id: BRAND });
    expect(credits.assertTeamWritable).not.toHaveBeenCalled();
  });
});
