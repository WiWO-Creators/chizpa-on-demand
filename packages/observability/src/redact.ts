/** Redacción de datos sensibles antes de persistir contexto, props o mensajes. */

export const REDACTED = "[redacted]";

/** Claves cuyo valor nunca se guarda. */
const SENSITIVE_KEY = /pass(word|wd)?|token|secret|authorization|cookie|api[-_]?key|credential|bearer|private[-_]?key|session[-_]?id|signature/i;
const EMAIL_KEY = /e[-_]?mail/i;
const EMAIL_VALUE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
/** `Bearer xxx`, `token=xxx`, `password: xxx`, `sk_live_xxx` dentro de texto libre. */
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const KEY_VALUE =
  /(?<![A-Za-z0-9])((?:[A-Za-z0-9]+[_-])*(?:pass(?:word|wd)?|token|secret|api[-_]?key|authorization|access[-_]?key))(["']?\s*[:=]\s*["']?)[^\s"'&,;}]+/gi;
/** Claves de proveedor con forma conocida: Stripe, Anthropic/OpenAI, AWS y GitHub. */
const PROVIDER_KEYS = [
  /\b(?:sk|pk|rk|whsec)_(?:live|test)?_?[A-Za-z0-9]{10,}\b/g,
  /\bsk-[A-Za-z0-9-]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
];
/** Credenciales embebidas en una URL: `://usuario:clave@host`. */
const URL_CREDENTIALS = /(:\/\/)[^\s/@:]+:[^\s/@]+@/g;

export interface RedactOptions {
  /** Enmascara claves `email` y valores con forma de correo. */
  redactEmail: boolean;
  /** Profundidad máxima; más abajo se reemplaza por `[truncated]`. */
  maxDepth?: number;
  /** Largo máximo de cada string. */
  maxString?: number;
  /** Máximo de claves por objeto y de elementos por arreglo. */
  maxItems?: number;
}

const DEFAULTS = { maxDepth: 6, maxString: 1_000, maxItems: 50 };

/**
 * Limpia secretos de un texto libre (mensajes de error, stacks, URLs).
 * @param text Texto original.
 * @param redactEmail Si también enmascara correos.
 * @returns Texto sin tokens, contraseñas ni claves de proveedor reconocibles.
 */
export function scrubText(text: string, redactEmail: boolean): string {
  let out = text
    .replace(URL_CREDENTIALS, `$1${REDACTED}@`)
    .replace(BEARER, `Bearer ${REDACTED}`)
    .replace(KEY_VALUE, `$1$2${REDACTED}`);
  for (const pattern of PROVIDER_KEYS) out = out.replace(pattern, REDACTED);
  if (redactEmail) out = out.replace(EMAIL_VALUE, REDACTED);
  return out;
}

/**
 * Copia un valor arbitrario como JSON seguro: redacta claves sensibles,
 * acota profundidad/tamaño y resuelve ciclos y tipos no serializables.
 * @param value Valor original (contexto de error o props de evento).
 * @param options Opciones de redacción y límites.
 * @returns Valor serializable sin datos sensibles.
 */
export function redact(value: unknown, options: RedactOptions): unknown {
  const limits = { ...DEFAULTS, ...options };
  return walk(value, limits, 0, new WeakSet());
}

type Limits = Required<RedactOptions>;

/**
 * Recorre recursivamente un valor aplicando la redacción.
 * @param value Valor actual.
 * @param limits Límites y opciones.
 * @param depth Profundidad actual.
 * @param seen Objetos ya visitados (ciclos).
 */
function walk(value: unknown, limits: Limits, depth: number, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === "string") return clip(scrubText(value, limits.redactEmail), limits.maxString);
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (typeof value !== "object") return undefined;
  if (seen.has(value)) return "[circular]";
  if (depth >= limits.maxDepth) return "[truncated]";
  seen.add(value);
  if (Array.isArray(value)) return value.slice(0, limits.maxItems).map((item) => walk(item, limits, depth + 1, seen) ?? null);
  const source = value instanceof Error ? { name: value.name, message: value.message } : (value as Record<string, unknown>);
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(source).slice(0, limits.maxItems)) {
    if (SENSITIVE_KEY.test(key) || (limits.redactEmail && EMAIL_KEY.test(key))) {
      out[key] = REDACTED;
      continue;
    }
    const clean = walk(item, limits, depth + 1, seen);
    if (clean !== undefined) out[key] = clean;
  }
  return out;
}

/**
 * Recorta un texto con una marca de truncado.
 * @param text Texto original.
 * @param max Largo máximo.
 */
export function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}

/**
 * Tamaño en bytes del JSON de un valor.
 * @param value Valor serializable.
 */
export function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value) ?? "", "utf8");
}
