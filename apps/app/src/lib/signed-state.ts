import "server-only";
import { AppError } from "@chizpa/shared";
import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "./env";

/**
 * Firma HMAC del payload, separada por propósito para que un `state` de un
 * flujo no sirva en otro.
 */
const sign = (purpose: string, payload: string) =>
  createHmac("sha256", env().BETTER_AUTH_SECRET)
    .update(`${purpose}:${payload}`)
    .digest("base64url");

/**
 * `state` firmado y con vencimiento que viaja por un OAuth y vuelve en el
 * callback.
 * @param purpose Flujo que lo emite (por ejemplo `social-connect`).
 * @param data Datos a recuperar en el callback.
 * @param ttlMs Vigencia en milisegundos.
 */
export function signState(
  purpose: string,
  data: Record<string, unknown>,
  ttlMs: number,
): string {
  const payload = Buffer.from(
    JSON.stringify({ ...data, exp: Date.now() + ttlMs }),
  ).toString("base64url");
  return `${payload}.${sign(purpose, payload)}`;
}

/**
 * Valida un `state` firmado y devuelve sus datos.
 * @param purpose Flujo esperado.
 * @param value `state` de la query.
 * @returns Datos firmados (sin validar su forma: lo hace quien llama).
 * @throws AppError FORBIDDEN si la firma no coincide o venció.
 */
export function verifyState(
  purpose: string,
  value: string | null,
): Record<string, unknown> {
  const [payload, signature] = (value ?? "").split(".");
  const expected = payload ? Buffer.from(sign(purpose, payload)) : null;
  const received = Buffer.from(signature ?? "");
  if (
    !payload ||
    !expected ||
    expected.length !== received.length ||
    !timingSafeEqual(expected, received)
  ) {
    throw new AppError("FORBIDDEN", "Conexión inválida.");
  }
  const data = JSON.parse(
    Buffer.from(payload, "base64url").toString("utf8"),
  ) as Record<string, unknown>;
  if (typeof data.exp !== "number" || data.exp < Date.now()) {
    throw new AppError("FORBIDDEN", "La conexión venció.");
  }
  return data;
}
