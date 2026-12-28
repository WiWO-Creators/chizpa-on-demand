/**
 * Verificación de los webhooks de WiwoLab (API de socios).
 *
 * Firma: cabecera `Lab-Signature: t=<unix>,v1=<hex>[,v1=<hex>]`, con HMAC-SHA256 del
 * texto `"<t>." + cuerpoCrudo` y como clave la cadena completa `whsec_...`. Durante una
 * rotación Lab firma con los dos secretos (dos `v1`), así que basta que uno coincida.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

/** Ventana por defecto entre la marca de tiempo firmada y la hora actual. */
export const LAB_WEBHOOK_DEFAULT_TOLERANCE_SECONDS = 300;

/** Eventos de trabajo que Lab emite. */
export const LAB_JOB_EVENTS = ["job.succeeded", "job.failed", "job.canceled"] as const;
export type LabJobEventType = (typeof LAB_JOB_EVENTS)[number];

/** Cuerpo de un evento de Lab ya validado. */
export interface LabWebhookEvent {
  eventId: string;
  event: LabJobEventType;
  jobId: string;
  /** Referencia que Chizpa envió al crear el trabajo (el id del asset). */
  externalRef: string | null;
  status: string;
  /** Millicréditos cobrados por Lab; 0 si no hubo cobro. */
  chargedMilli: number;
}

/** Partes de la cabecera `Lab-Signature`. */
interface ParsedSignature {
  timestamp: number;
  signatures: string[];
}

/**
 * Separa la cabecera en marca de tiempo y firmas `v1`.
 * @param header Valor de `Lab-Signature`.
 * @returns Las partes, o `null` si la cabecera no tiene la forma esperada.
 */
function parseSignatureHeader(header: string | null): ParsedSignature | null {
  if (!header) return null;
  let timestamp: number | null = null;
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (key === "t" && /^\d{1,12}$/.test(value)) timestamp = Number(value);
    else if (key === "v1" && /^[0-9a-f]{64}$/i.test(value)) signatures.push(value.toLowerCase());
  }
  return timestamp === null || signatures.length === 0 ? null : { timestamp, signatures };
}

/**
 * Compara dos firmas hex en tiempo constante.
 * @param expected Firma calculada.
 * @param received Firma recibida.
 * @returns `true` si son idénticas.
 */
function sameSignature(expected: string, received: string): boolean {
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(received, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Verifica la firma de un webhook de Lab y su antigüedad.
 * @param rawBody Cuerpo exacto recibido (sin reserializar).
 * @param header Valor de la cabecera `Lab-Signature`.
 * @param secrets Secretos `whsec_...` vigentes (más de uno durante una rotación).
 * @param now Hora actual.
 * @param toleranceSeconds Ventana máxima entre `t` y `now`, en cualquier sentido.
 * @returns `true` si alguna firma `v1` coincide con algún secreto y la marca está en ventana.
 */
export function verifyLabSignature(rawBody: string, header: string | null, secrets: readonly string[], now: Date = new Date(), toleranceSeconds: number = LAB_WEBHOOK_DEFAULT_TOLERANCE_SECONDS): boolean {
  const parsed = parseSignatureHeader(header);
  if (!parsed || secrets.length === 0) return false;
  if (Math.abs(Math.floor(now.getTime() / 1000) - parsed.timestamp) > toleranceSeconds) return false;
  const signed = `${parsed.timestamp}.${rawBody}`;
  let valid = false;
  for (const secret of secrets) {
    const expected = createHmac("sha256", secret).update(signed, "utf8").digest("hex");
    for (const received of parsed.signatures) valid = sameSignature(expected, received) || valid;
  }
  return valid;
}

/**
 * Lista los secretos de una variable separada por comas (soporta la rotación).
 * @param value Valor de `LAB_WEBHOOK_SECRET`.
 * @returns Secretos sin espacios ni vacíos.
 */
export function parseLabWebhookSecrets(value: string | undefined): string[] {
  return (value ?? "").split(",").map((secret) => secret.trim()).filter(Boolean);
}

/**
 * Valida la forma del cuerpo del evento (ya firmado).
 * @param raw Cuerpo crudo.
 * @returns El evento, o `null` si no es un JSON con los campos obligatorios.
 */
export function parseLabEvent(raw: string): LabWebhookEvent | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const { eventId, event, jobId, externalRef, status, chargedMilli } = body;
  if (typeof eventId !== "string" || !eventId || typeof jobId !== "string" || !jobId) return null;
  if (typeof event !== "string" || !(LAB_JOB_EVENTS as readonly string[]).includes(event)) return null;
  const charged = typeof chargedMilli === "number" && Number.isFinite(chargedMilli) && chargedMilli >= 0 ? chargedMilli : 0;
  return {
    eventId,
    event: event as LabJobEventType,
    jobId,
    externalRef: typeof externalRef === "string" && externalRef ? externalRef : null,
    status: typeof status === "string" ? status : "",
    chargedMilli: charged,
  };
}
