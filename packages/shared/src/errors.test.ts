import { describe, expect, it } from "vitest";
import { AppError, toErrorResponse } from "./errors";

describe("toErrorResponse", () => {
  it("usa el status y el código del AppError", () => {
    const { status, body } = toErrorResponse(new AppError("CREDITS_INSUFFICIENT", "Faltan créditos", { needed: 2 }));
    expect(status).toBe(402);
    expect(body).toEqual({ error: { code: "CREDITS_INSUFFICIENT", message: "Faltan créditos", details: { needed: 2 } } });
  });

  it("omite details cuando no hay", () => {
    const { body } = toErrorResponse(new AppError("NOT_FOUND", "No existe"));
    expect(body.error).not.toHaveProperty("details");
  });

  it("oculta errores desconocidos como INTERNAL", () => {
    const { status, body } = toErrorResponse(new Error("detalle sensible"));
    expect(status).toBe(500);
    expect(body.error.message).not.toContain("sensible");
  });
});
