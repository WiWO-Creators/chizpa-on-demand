/** Normalización de errores y huella estable para agruparlos. */
import { createHash } from "node:crypto";
import { clip } from "./redact";

export interface NormalizedError {
  name: string;
  message: string;
  stack: string | undefined;
}

const MAX_MESSAGE = 2_000;
export const MAX_STACK = 8_000;
/** Frames del stack que entran en la huella: los de más abajo cambian con el llamador. */
const STACK_FRAMES = 3;

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const HEX_ID = /\b[0-9a-f]{8,}\b/gi;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const QUOTED = /(["'`])(?:(?!\1).){1,200}\1/g;
const NUMBER = /\b\d+(?:\.\d+)?\b/g;

/**
 * Convierte cualquier valor lanzado en un error uniforme.
 * @param err `Error`, string, objeto con `message` o cualquier otro valor.
 * @returns Nombre, mensaje y stack (si existe), acotados.
 */
export function normalizeError(err: unknown): NormalizedError {
  if (err instanceof Error) {
    return { name: err.name || "Error", message: clip(err.message, MAX_MESSAGE), stack: err.stack ? clip(err.stack, MAX_STACK) : undefined };
  }
  if (typeof err === "string") return { name: "Error", message: clip(err, MAX_MESSAGE), stack: undefined };
  if (err && typeof err === "object") {
    const { name, message, stack } = err as Record<string, unknown>;
    return {
      name: typeof name === "string" && name ? name : "NonError",
      message: clip(typeof message === "string" ? message : safeStringify(err), MAX_MESSAGE),
      stack: typeof stack === "string" ? clip(stack, MAX_STACK) : undefined,
    };
  }
  return { name: "NonError", message: clip(String(err), MAX_MESSAGE), stack: undefined };
}

/**
 * JSON.stringify que no lanza ante ciclos o BigInt.
 * @param value Valor a serializar.
 */
function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
}

/**
 * Quita de un mensaje lo que varía entre ocurrencias del mismo error: ids,
 * UUID, correos, textos entre comillas y números.
 * @param message Mensaje original.
 * @returns Mensaje con marcadores `<uuid>`, `<id>`, `<email>`, `<str>`, `<n>`.
 */
export function normalizeMessage(message: string): string {
  return message
    .replace(UUID, "<uuid>")
    .replace(EMAIL, "<email>")
    .replace(QUOTED, "<str>")
    .replace(HEX_ID, "<id>")
    .replace(NUMBER, "<n>")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Firma de las primeras líneas de un stack: función + archivo, sin líneas,
 * columnas, hashes de bundle ni rutas absolutas (estable entre despliegues).
 * @param stack Stack original.
 * @param frames Cantidad de frames a considerar.
 * @returns Frames normalizados unidos por `|`; vacío si no hay stack.
 */
export function stackSignature(stack: string | undefined, frames = STACK_FRAMES): string {
  if (!stack) return "";
  return stack
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("at "))
    .slice(0, frames)
    .map(normalizeFrame)
    .join("|");
}

/**
 * Normaliza un frame `at fn (/ruta/archivo.js:10:5)`.
 * @param line Línea del stack.
 */
function normalizeFrame(line: string): string {
  const withoutAt = line.slice(3).replace(/^async\s+/, "");
  const match = /^(.*?)\s*\((.*)\)$/.exec(withoutAt);
  const fn = match ? match[1] : "";
  const location = match ? match[2] : withoutAt;
  const file = (location ?? "")
    .replace(/:\d+(?::\d+)?$/, "")
    .split(/[\\/]/)
    .pop()!
    .replace(/[-_.]?[0-9a-f]{6,}/gi, "")
    .replace(/\?.*$/, "");
  return `${fn ?? ""}@${file}`;
}

/**
 * Huella estable de un error: hash de nombre + mensaje normalizado + frames
 * superiores del stack. Dos ocurrencias del mismo fallo con ids o números
 * distintos producen la misma huella.
 * @param error Error ya normalizado.
 * @returns Hex de 32 caracteres.
 */
export function computeFingerprint(error: NormalizedError): string {
  const input = [error.name, normalizeMessage(error.message), stackSignature(error.stack)].join("\n");
  return createHash("sha256").update(input).digest("hex").slice(0, 32);
}
