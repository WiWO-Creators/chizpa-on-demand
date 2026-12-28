/**
 * Cliente de la API partner de WiwoLab (`/api/v1/partner`): catálogo, cotización,
 * imágenes asíncronas con `Idempotency-Key`, polling de jobs, saldo y uso.
 * Contrato: `docs/plataforma/20-api-lab-para-chizpa.md` y la `partner-api.md` de Lab.
 *
 * Reintentos con la misma `Idempotency-Key` ante red caída, timeout, 429 y 5xx; nunca
 * ante 402 ni errores de validación. La API key solo viaja en la cabecera de las
 * llamadas a Lab: no se imprime, no se incluye en errores y no se envía al descargar
 * las imágenes (URLs firmadas de otro host).
 */
import { randomUUID } from "node:crypto";

/** Variables de entorno de Lab (`LAB_*`). */
type Env = Record<string, string | undefined>;

const MILLI_PER_CREDIT = 1000;
const KEY_MAX_LENGTH = 120;
const MAX_KEY_SEQUENCE = 20;
const ERROR_DETAIL_MAX = 300;

/** Configuración del cliente. Todo sale del entorno (`labConfig`). */
export interface LabConfig {
  /** Base de la API partner, sin barra final (p. ej. `https://lab.wiwo.center/api/v1/partner`). */
  baseUrl: string;
  apiKey: string;
  /** Tope de cada petición HTTP. */
  requestTimeoutMs: number;
  /** Tope total de espera de un job. */
  jobTimeoutMs: number;
  /** Primera espera del polling; crece ×1,5 hasta `pollMaxMs`. */
  pollMs: number;
  pollMaxMs: number;
  /** Reintentos de una petición (red, timeout, 429, 5xx) con la misma `Idempotency-Key`. */
  maxRetries: number;
  /** Base del backoff exponencial entre reintentos. */
  retryBaseMs: number;
  /** Espera máxima aceptada por un reintento (también para `Retry-After`). */
  retryMaxMs: number;
  /** Jobs nuevos que se crean por llamada si el proveedor falla de forma reintentable. */
  maxJobAttempts: number;
  /** Tope de bytes por imagen descargada. */
  maxImageBytes: number;
  /** Hosts desde los que se permite descargar imágenes (además del host de la API). */
  allowedHosts: string[];
  /** Vigencia del catálogo `GET /models` en memoria; 0 lo consulta cada vez. */
  modelsTtlMs: number;
}

/** Conversión de costos de Lab a créditos de Chizpa (guardia de margen). */
export interface LabPricing {
  /** USD por crédito de Lab de respaldo: solo rige si el catálogo de Lab no trae `priceUsd` (Lab viejo). */
  creditUsd: number;
  /** Override explícito de USD por crédito de modelos concretos; tiene prioridad sobre el catálogo de Lab. */
  creditUsdByModel: Record<string, number>;
  /** USD por crédito de Chizpa. */
  chizpaCreditUsd: number;
  /** Margen mínimo sobre el costo de Lab (0,3 = 30 %). */
  minMargin: number;
}

/**
 * Lee un número positivo de una variable.
 * @param value Texto.
 * @param fallback Valor si falta o es inválido.
 */
function positive(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return value?.trim() && Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Lee un entero ≥ 0 de una variable.
 * @param value Texto.
 * @param fallback Valor si falta o es inválido.
 */
function nonNegativeInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return value?.trim() && Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

/** `true` para https, o http solo hacia la propia máquina (desarrollo y pruebas). */
function isSecureUrl(url: URL): boolean {
  return url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
}

/**
 * Valida la URL base de Lab: https, o http solo hacia la propia máquina (desarrollo y pruebas).
 * @param raw Valor de `LAB_API_URL`.
 * @throws Error si no es una URL permitida.
 */
function parseBaseUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("LAB_API_URL no es una URL válida");
  }
  if (!isSecureUrl(url)) throw new Error("LAB_API_URL debe usar https");
  return url;
}

/**
 * Configuración del cliente de Lab desde el entorno.
 * @param env Variables (por defecto `process.env`).
 * @throws Error si faltan `LAB_API_URL` o `LAB_API_KEY`, o la URL es insegura.
 */
export function labConfig(env: Env = process.env): LabConfig {
  const rawUrl = env.LAB_API_URL?.trim();
  const apiKey = env.LAB_API_KEY?.trim();
  if (!rawUrl || !apiKey) throw new Error("Falta LAB_API_URL y LAB_API_KEY para usar el proveedor de IA \"lab\"");
  const url = parseBaseUrl(rawUrl);
  const extraHosts = (env.LAB_ALLOWED_HOSTS ?? "").split(",").map((host) => host.trim().toLowerCase()).filter(Boolean);
  return {
    baseUrl: rawUrl.replace(/\/+$/, ""),
    apiKey,
    requestTimeoutMs: positive(env.LAB_REQUEST_TIMEOUT_MS, 30_000),
    jobTimeoutMs: positive(env.LAB_JOB_TIMEOUT_MS, 300_000),
    pollMs: positive(env.LAB_POLL_MS, 1_000),
    pollMaxMs: positive(env.LAB_POLL_MAX_MS, 8_000),
    maxRetries: nonNegativeInt(env.LAB_MAX_RETRIES, 3),
    retryBaseMs: positive(env.LAB_RETRY_BASE_MS, 500),
    retryMaxMs: positive(env.LAB_RETRY_MAX_MS, 30_000),
    maxJobAttempts: Math.max(1, nonNegativeInt(env.LAB_MAX_JOB_ATTEMPTS, 1)),
    maxImageBytes: positive(env.LAB_MAX_IMAGE_BYTES, 25 * 1024 * 1024),
    allowedHosts: [url.hostname.toLowerCase(), ...extraHosts],
    modelsTtlMs: nonNegativeInt(env.LAB_MODELS_TTL_SECONDS, 300) * 1000,
  };
}

/**
 * Lee `LAB_CREDIT_USD_BY_MODEL`: objeto JSON `{ "<modelo>": <USD por crédito> }`.
 * @param raw Valor de la variable.
 * @throws Error si no es un objeto JSON de números positivos.
 */
function creditUsdByModel(raw: string | undefined): Record<string, number> {
  if (!raw?.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("LAB_CREDIT_USD_BY_MODEL no es un JSON válido");
  }
  const entries = typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? Object.entries(parsed) : null;
  if (!entries || !entries.every(([, value]) => typeof value === "number" && Number.isFinite(value) && value > 0)) {
    throw new Error("LAB_CREDIT_USD_BY_MODEL debe ser un objeto { modelo: USD por crédito } con números positivos");
  }
  return Object.fromEntries(entries) as Record<string, number>;
}

/**
 * Constantes de conversión para la guardia de margen (ver doc 20 §2.2).
 * @param env Variables (por defecto `process.env`).
 * @throws Error si `LAB_CREDIT_USD_BY_MODEL` es inválida.
 */
export function labPricing(env: Env = process.env): LabPricing {
  return {
    creditUsd: positive(env.LAB_CREDIT_USD, 0.00875),
    creditUsdByModel: creditUsdByModel(env.LAB_CREDIT_USD_BY_MODEL),
    chizpaCreditUsd: positive(env.CHIZPA_CREDIT_USD, 0.25),
    minMargin: nonNegativeMargin(env.LAB_MIN_MARGIN),
  };
}

/**
 * USD por crédito implícito en el catálogo de Lab: `priceUsd ÷ (priceMilli/1000)`. Lab es la única
 * fuente del valor del crédito; Chizpa no lo define.
 * @param model Entrada del catálogo (`GET /models`), si se conoce.
 * @returns El valor, o `undefined` si el catálogo no trae `priceUsd` (Lab viejo) o los números no sirven.
 */
export function labCatalogCreditUsd(model: Pick<LabModel, "priceMilli" | "priceUsd"> | undefined): number | undefined {
  if (!model || typeof model.priceUsd !== "number" || !(model.priceUsd > 0) || !(model.priceMilli > 0)) return undefined;
  const rate = model.priceUsd / (model.priceMilli / MILLI_PER_CREDIT);
  return Number.isFinite(rate) ? rate : undefined;
}

/**
 * USD por crédito de Lab de un modelo. Prioridad: override explícito `LAB_CREDIT_USD_BY_MODEL`; el valor
 * implícito en el catálogo de Lab; y, solo si el catálogo no trae `priceUsd` (Lab viejo), `LAB_CREDIT_USD`.
 * @param pricing Constantes de conversión.
 * @param model Modelo de Lab (`seedream-5.0`…).
 * @param catalogModel Entrada del modelo en el catálogo de Lab, si se conoce.
 */
export function labCreditUsd(pricing: LabPricing, model: string | null | undefined, catalogModel?: Pick<LabModel, "priceMilli" | "priceUsd">): number {
  const override = model ? pricing.creditUsdByModel[model] : undefined;
  return override ?? labCatalogCreditUsd(catalogModel) ?? pricing.creditUsd;
}

/**
 * Igual que `labCreditUsd`, pero consulta el catálogo de Lab (con su caché en memoria) cuando no hay
 * override. Si el catálogo no responde cae al valor general: la generación fallará por su cuenta al
 * pedir ese mismo catálogo, y el registro de costos nunca debe depender de Lab.
 * @param pricing Constantes de conversión.
 * @param model Modelo de Lab (`seedream-5.0`…).
 * @param signal Cancelación (se propaga como error).
 * @throws Error de cancelación si `signal` se abortó.
 */
export async function resolveLabCreditUsd(pricing: LabPricing, model: string | null | undefined, signal?: AbortSignal): Promise<number> {
  if (!model || pricing.creditUsdByModel[model] !== undefined) return labCreditUsd(pricing, model);
  try {
    return labCreditUsd(pricing, model, await createLabClient(labConfig()).model(model, signal));
  } catch {
    signal?.throwIfAborted();
    return labCreditUsd(pricing, model);
  }
}

/** Margen mínimo (≥ 0, admite decimales); 0,3 por defecto. */
function nonNegativeMargin(value: string | undefined): number {
  const parsed = Number(value);
  return value?.trim() && Number.isFinite(parsed) && parsed >= 0 ? parsed : 0.3;
}

/**
 * Precio máximo en millicréditos de Lab que puede costar una operación para que Chizpa
 * conserve el margen mínimo: `precio al usuario / (1 + margen)` convertido a créditos de Lab.
 * @param userHundredths Créditos de Chizpa reservados al usuario, en centésimas.
 * @param pricing Constantes de conversión.
 * @param creditUsd USD por crédito de Lab del modelo usado (ver `labCreditUsd` / `resolveLabCreditUsd`).
 * @returns Entero ≥ 0.
 */
export function labMaxPriceMilli(userHundredths: number, pricing: LabPricing, creditUsd: number): number {
  const userUsd = (userHundredths / 100) * pricing.chizpaCreditUsd;
  const maxLabUsd = userUsd / (1 + pricing.minMargin);
  return Math.max(0, Math.floor((maxLabUsd / creditUsd) * MILLI_PER_CREDIT));
}

/** Costo en millonésimas de dólar de un cobro de Lab. */
export function labCostMicros(chargedMilli: number, creditUsd: number): number {
  return Math.round((chargedMilli / MILLI_PER_CREDIT) * creditUsd * 1_000_000);
}

// --- Errores -----------------------------------------------------------------------------

/** Datos comunes de un error de Lab. */
export interface LabErrorInit {
  message: string;
  code: string;
  /** Estado HTTP, o 0 si no hubo respuesta. */
  status?: number;
  /** Si repetir el mismo pedido (misma `Idempotency-Key`) puede funcionar. */
  retryable?: boolean;
  retryAfterSeconds?: number;
}

/** Error de la API de Lab. Tratar por `code`, no por el texto. */
export class LabError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryable: boolean;
  readonly retryAfterSeconds?: number;

  constructor(init: LabErrorInit) {
    super(init.message);
    this.name = new.target.name;
    this.code = init.code;
    this.status = init.status ?? 0;
    this.retryable = init.retryable ?? false;
    this.retryAfterSeconds = init.retryAfterSeconds;
  }
}

/** 402: el saldo de Chizpa en Lab no alcanza. Es un problema de infraestructura, no del usuario. */
export class LabInsufficientBalanceError extends LabError {
  readonly requiredMilli?: number;
  readonly availableMilli?: number;

  constructor(init: LabErrorInit & { requiredMilli?: number; availableMilli?: number }) {
    super({ ...init, retryable: false });
    this.requiredMilli = init.requiredMilli;
    this.availableMilli = init.availableMilli;
  }
}

/** 429: límite de la key, concurrencia o tope diario. */
export class LabRateLimitedError extends LabError {}

/** 400: el pedido no es válido; `fields` detalla cada campo. */
export class LabValidationError extends LabError {
  readonly fields: { field: string; message: string }[];

  constructor(init: LabErrorInit & { fields?: { field: string; message: string }[] }) {
    super({ ...init, retryable: false });
    this.fields = init.fields ?? [];
  }
}

/** El job no llegó a estado final antes de `jobTimeoutMs` (sigue vivo en Lab: reintentar lo retoma). */
export class LabTimeoutError extends LabError {
  readonly jobId: string;

  constructor(jobId: string, timeoutMs: number) {
    super({ message: `El job ${jobId} de Lab no terminó en ${timeoutMs} ms`, code: "job_timeout", retryable: true });
    this.jobId = jobId;
  }
}

/** El job terminó en `failed`, `expired` o `canceled`. Lab ya liberó su reserva. */
export class LabJobFailedError extends LabError {
  readonly jobId: string;

  constructor(job: LabJob) {
    super({
      message: job.error?.message?.slice(0, ERROR_DETAIL_MAX) ?? `El job ${job.jobId} terminó en ${job.status}`,
      code: job.error?.code ?? job.status,
      retryable: job.status === "canceled" ? false : (job.error?.retryable ?? true),
    });
    this.jobId = job.jobId;
  }
}

/** Mensaje fijo que ve el usuario cuando Lab no está disponible (no hay fallback a otro proveedor). */
export const LAB_UNAVAILABLE_MESSAGE = "El servicio de generación de imágenes no está disponible por ahora. Inténtalo más tarde.";

/**
 * Lab no está disponible: no responde (red o timeout), responde 5xx agotados los reintentos, o no
 * está configurado estando seleccionado. Definitivo por defecto (el cliente ya reintentó y la cola no
 * repite); `retryable` solo si el job ya existe en Lab y repetir la llamada lo recupera sin cobrar de nuevo.
 * `message` es el detalle técnico para logs; al usuario se le muestra `LAB_UNAVAILABLE_MESSAGE`.
 */
export class LabUnavailableError extends LabError {
  constructor(init: { reason: string; code?: string; status?: number; retryable?: boolean; cause?: unknown }) {
    super({ message: `Lab no disponible: ${init.reason}`, code: init.code ?? "lab_unavailable", status: init.status, retryable: init.retryable ?? false });
    if (init.cause !== undefined) this.cause = init.cause;
  }
}

/** El modelo pedido no figura en el catálogo de Lab (`IMAGE_MODEL` mal escrito o modelo retirado). */
export class LabModelNotFoundError extends LabError {
  readonly model: string;

  constructor(model: string) {
    super({ message: `El modelo "${model}" no está en el catálogo de Lab`, code: "model_not_found", retryable: false });
    this.model = model;
  }
}

/** El precio de Lab rompe el margen mínimo de Chizpa: no se genera. Es un error de configuración de precios. */
export class LabPriceGuardError extends LabError {
  readonly priceMilli: number;
  readonly maxPriceMilli: number;

  constructor(priceMilli: number, maxPriceMilli: number) {
    super({ message: `Lab cobraría ${priceMilli} millicréditos y el máximo con margen es ${maxPriceMilli}`, code: "price_guard", retryable: false });
    this.priceMilli = priceMilli;
    this.maxPriceMilli = maxPriceMilli;
  }
}

// --- Tipos del contrato ------------------------------------------------------------------

export type LabJobStatus = "queued" | "running" | "succeeded" | "failed" | "canceled" | "expired";

export interface LabModel {
  model: string;
  label: string;
  type: string;
  priceMilli: number;
  /** Precio por imagen en USD que publica Lab; falta en un Lab viejo. */
  priceUsd?: number;
  maxCount: number;
  aspectRatios: string[];
  defaultAspectRatio: string;
  maxReferences: number;
  maxPromptChars: number;
}

export interface LabModels {
  models: LabModel[];
  /** USD por crédito con que Lab calculó los `priceUsd`; falta en un Lab viejo. */
  creditUsd?: number;
  priceVersion: string;
}

export interface LabQuote {
  quoteId: string;
  model: string;
  count: number;
  unitPriceMilli: number;
  priceMilli: number;
  /** Precio por imagen y total en USD, y USD por crédito usado; faltan en un Lab viejo. */
  unitPriceUsd?: number;
  priceUsd?: number;
  creditUsd?: number;
  priceVersion: string;
  expiresAt: string;
}

export interface LabReference {
  /** Base64 puro, sin prefijo `data:`. */
  data: string;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
}

export interface LabImageRequest {
  model: string;
  prompt: string;
  count: number;
  aspectRatio?: string;
  externalRef?: string;
  references?: LabReference[];
}

export interface LabOutput {
  url: string;
  mimeType: string;
  expiresAt: string;
}

export interface LabJob {
  jobId: string;
  status: LabJobStatus;
  model: string;
  count: number;
  externalRef: string | null;
  reservedMilli: number;
  chargedMilli: number | null;
  releasedMilli: number | null;
  outputs?: LabOutput[];
  error?: { code: string; message: string; retryable?: boolean };
}

export interface LabBalance {
  balanceMilli: number;
  heldMilli: number;
  availableMilli: number;
}

export interface LabUsageLine {
  jobId: string;
  externalRef: string | null;
  model: string;
  status: string;
  reservedMilli: number;
  chargedMilli: number | null;
  releasedMilli: number | null;
  createdAt: string;
  completedAt: string | null;
}

export interface LabUsagePage {
  data: LabUsageLine[];
  nextCursor: string | null;
}

export interface LabUsageQuery {
  from?: string;
  to?: string;
  cursor?: string;
  limit?: number;
}

/** Imagen descargada de un job. */
export interface LabDownloaded {
  bytes: Uint8Array;
  mime: string;
}

// --- Cliente HTTP ------------------------------------------------------------------------

/** Dependencias sustituibles en pruebas. */
export interface LabClientDeps {
  fetch?: typeof fetch;
}

export interface LabClient {
  models(signal?: AbortSignal): Promise<LabModels>;
  /**
   * Un modelo del catálogo, con caché en memoria (`modelsTtlMs`) compartida entre clientes de la misma API.
   * @throws LabModelNotFoundError si no figura.
   */
  model(name: string, signal?: AbortSignal): Promise<LabModel>;
  quote(input: { model: string; count: number }, signal?: AbortSignal): Promise<LabQuote>;
  /** Crea (o repite, si la llave ya existe) un job de imagen. */
  createImage(request: LabImageRequest, idempotencyKey: string, signal?: AbortSignal): Promise<{ job: LabJob; replayed: boolean }>;
  getJob(jobId: string, signal?: AbortSignal): Promise<{ job: LabJob; retryAfterMs: number | null }>;
  cancelJob(jobId: string, signal?: AbortSignal): Promise<LabJob>;
  /** Consulta el job con backoff hasta un estado final o `jobTimeoutMs`. */
  waitForJob(jobId: string, signal?: AbortSignal): Promise<LabJob>;
  balance(signal?: AbortSignal): Promise<LabBalance>;
  usage(query?: LabUsageQuery, signal?: AbortSignal): Promise<LabUsagePage>;
  /** Descarga una salida del job (solo hosts permitidos, con tope de bytes). */
  download(output: LabOutput, signal?: AbortSignal): Promise<LabDownloaded>;
}

/** Catálogo en memoria por API base: el worker crea un cliente por llamada, la caché debe sobrevivirlos. */
const catalogCache = new Map<string, { models: LabModels; expiresAt: number }>();

/** Vacía la caché del catálogo (pruebas, o tras cambiar precios en Lab). */
export function resetLabModelsCache(): void {
  catalogCache.clear();
}

/** `true` si el fallo indica que Lab no responde: red, timeout o 5xx. */
function isOutage(failure: LabError): boolean {
  return failure.code === "network_error" || failure.code === "timeout" || failure.status >= 500;
}

const TERMINAL: readonly LabJobStatus[] = ["succeeded", "failed", "canceled", "expired"];
const IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);

/**
 * Espera `ms` o hasta que se cancele la señal.
 * @param ms Milisegundos.
 * @param signal Cancelación (lanza su razón).
 */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal!.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Segundos de un `Retry-After` numérico, o `null`. */
function retryAfterSeconds(value: string | null): number | null {
  const seconds = Number(value);
  return value !== null && value.trim() !== "" && Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

/** Interpreta el cuerpo de un error `application/problem+json`; ignora lo que no sea un objeto. */
function parseProblem(text: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Convierte una respuesta de error de Lab en un error tipado. Consume el cuerpo.
 * @param res Respuesta con estado ≥ 400.
 */
async function errorFromResponse(res: Response): Promise<LabError> {
  const problem = parseProblem(await res.text().catch(() => ""));
  const code = typeof problem.code === "string" ? problem.code : `http_${res.status}`;
  const detail = typeof problem.detail === "string" ? problem.detail.slice(0, ERROR_DETAIL_MAX) : `Lab respondió ${res.status}`;
  const header = retryAfterSeconds(res.headers.get("retry-after"));
  const body = typeof problem.retryAfterSeconds === "number" ? problem.retryAfterSeconds : null;
  const retryAfter = header ?? body ?? undefined;
  const base = { message: `Lab ${res.status} ${code}: ${detail}`, code, status: res.status, retryAfterSeconds: retryAfter };
  if (res.status === 402) {
    return new LabInsufficientBalanceError({ ...base, requiredMilli: numberOrUndefined(problem.requiredMilli), availableMilli: numberOrUndefined(problem.availableMilli) });
  }
  if (res.status === 429) return new LabRateLimitedError({ ...base, retryable: code !== "daily_spend_cap_exceeded" });
  if (res.status === 400) {
    const fields = Array.isArray(problem.errors) ? (problem.errors as { field: string; message: string }[]) : [];
    return new LabValidationError({ ...base, fields });
  }
  return new LabError({ ...base, retryable: res.status >= 500 });
}

function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

/**
 * Crea el cliente de Lab.
 * @param config Configuración (ver `labConfig`).
 * @param deps `fetch` sustituible.
 */
export function createLabClient(config: LabConfig, deps: LabClientDeps = {}): LabClient {
  const doFetch = deps.fetch ?? fetch;

  /** Una petición con timeout; `null` si falló por red o timeout (error en `failure`). */
  async function attemptOnce(url: string, init: RequestInit, signal?: AbortSignal): Promise<{ res: Response } | { failure: LabError }> {
    const timeout = AbortSignal.timeout(config.requestTimeoutMs);
    try {
      const res = await doFetch(url, { ...init, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      return { res };
    } catch (error) {
      if (signal?.aborted) throw signal.reason ?? error;
      const timedOut = timeout.aborted;
      return { failure: new LabError({ message: timedOut ? `Lab no respondió en ${config.requestTimeoutMs} ms` : "No se pudo contactar a Lab", code: timedOut ? "timeout" : "network_error", retryable: true }) };
    }
  }

  /** Espera antes del reintento `attempt` (0, 1…): `Retry-After` o backoff exponencial con jitter. */
  function waitBefore(failure: LabError, attempt: number): number {
    if (failure.retryAfterSeconds !== undefined) return failure.retryAfterSeconds * 1000;
    return Math.round(config.retryBaseMs * 2 ** attempt * (1 + Math.random() * 0.25));
  }

  /**
   * Envía con reintentos (red, timeout, 429 y 5xx). Devuelve la primera respuesta que no es
   * reintentable (éxito o error definitivo, ya convertido en excepción por el llamador). Si Lab no
   * responde agotados los reintentos lanza `LabUnavailableError`: definitivo antes de crear el job
   * y reintentable (`jobExists`) si el job ya existe, porque repetir la llamada lo recupera sin pagar otra vez.
   */
  async function send(url: string, init: RequestInit, signal?: AbortSignal, jobExists = false): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const outcome = await attemptOnce(url, init, signal);
      let failure: LabError | null = null;
      if ("failure" in outcome) failure = outcome.failure;
      else if (outcome.res.status === 429 || outcome.res.status >= 500) failure = await errorFromResponse(outcome.res);
      else return outcome.res;
      const wait = waitBefore(failure, attempt);
      if (!failure.retryable || attempt >= config.maxRetries || wait > config.retryMaxMs) {
        throw isOutage(failure) ? new LabUnavailableError({ reason: failure.message, code: failure.code, status: failure.status, retryable: jobExists, cause: failure }) : failure;
      }
      await sleep(wait, signal);
    }
  }

  /** Llamada JSON a la API partner con la key; lanza un `LabError` ante cualquier estado no 2xx. */
  async function api(method: string, path: string, options: { body?: unknown; headers?: Record<string, string>; signal?: AbortSignal; jobExists?: boolean } = {}): Promise<{ data: unknown; headers: Headers }> {
    const headers: Record<string, string> = { Authorization: `Bearer ${config.apiKey}`, Accept: "application/json", ...options.headers };
    const init: RequestInit = { method, headers };
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(options.body);
    }
    const res = await send(`${config.baseUrl}${path}`, init, options.signal, options.jobExists);
    if (!res.ok) throw await errorFromResponse(res);
    const data: unknown = await res.json().catch(() => {
      throw new LabError({ message: "Lab devolvió una respuesta que no es JSON", code: "invalid_response", status: res.status, retryable: true });
    });
    return { data, headers: res.headers };
  }

  /** Espera entre consultas: el mayor entre el intervalo y `Retry-After`, sin pasar del plazo. */
  function pollDelay(interval: number, retryAfterMs: number | null, remainingMs: number): number {
    return Math.max(0, Math.min(Math.max(interval, retryAfterMs ?? 0), remainingMs));
  }

  const client: LabClient = {
    async models(signal) {
      return (await api("GET", "/models", { signal })).data as LabModels;
    },
    async model(name, signal) {
      const cached = catalogCache.get(config.baseUrl);
      let catalog = cached && cached.expiresAt > Date.now() ? cached.models : undefined;
      if (!catalog) {
        catalog = await client.models(signal);
        if (config.modelsTtlMs > 0) catalogCache.set(config.baseUrl, { models: catalog, expiresAt: Date.now() + config.modelsTtlMs });
      }
      const found = catalog.models.find((entry) => entry.model === name);
      if (!found) throw new LabModelNotFoundError(name);
      return found;
    },
    async quote(input, signal) {
      return (await api("POST", "/quote", { body: { model: input.model, type: "image", params: { count: input.count } }, signal })).data as LabQuote;
    },
    async createImage(request, idempotencyKey, signal) {
      const { data, headers } = await api("POST", "/images", { body: request, headers: { "Idempotency-Key": idempotencyKey }, signal });
      return { job: data as LabJob, replayed: headers.get("idempotent-replayed") === "true" };
    },
    async getJob(jobId, signal) {
      const { data, headers } = await api("GET", `/jobs/${encodeURIComponent(jobId)}`, { signal, jobExists: true });
      const seconds = retryAfterSeconds(headers.get("retry-after"));
      return { job: data as LabJob, retryAfterMs: seconds === null ? null : seconds * 1000 };
    },
    async cancelJob(jobId, signal) {
      return (await api("POST", `/jobs/${encodeURIComponent(jobId)}/cancel`, { signal, jobExists: true })).data as LabJob;
    },
    async waitForJob(jobId, signal) {
      const deadline = Date.now() + config.jobTimeoutMs;
      let interval = config.pollMs;
      for (;;) {
        const { job, retryAfterMs } = await client.getJob(jobId, signal);
        if (TERMINAL.includes(job.status)) return job;
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw new LabTimeoutError(jobId, config.jobTimeoutMs);
        await sleep(pollDelay(interval, retryAfterMs, remaining), signal);
        interval = Math.min(Math.round(interval * 1.5), config.pollMaxMs);
      }
    },
    async balance(signal) {
      return (await api("GET", "/balance", { signal })).data as LabBalance;
    },
    async usage(query = {}, signal) {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) if (value !== undefined) params.set(key, String(value));
      const suffix = params.size > 0 ? `?${params}` : "";
      return (await api("GET", `/usage${suffix}`, { signal })).data as LabUsagePage;
    },
    async download(output, signal) {
      const url = parseDownloadUrl(output.url, config.allowedHosts);
      const res = await send(url.href, { method: "GET", redirect: "manual" }, signal, true);
      if (!res.ok) throw await downloadError(res);
      const mime = (res.headers.get("content-type") ?? output.mimeType).split(";")[0]!.trim().toLowerCase();
      if (!IMAGE_MIMES.has(mime)) throw new LabError({ message: `La salida de Lab no es una imagen (${mime || "sin tipo"})`, code: "invalid_output", retryable: false });
      return { bytes: await readLimited(res, config.maxImageBytes), mime };
    },
  };
  return client;
}

/**
 * Valida la URL de una salida: https y host permitido (nunca se sigue una URL arbitraria del JSON).
 * @param raw URL recibida.
 * @param allowedHosts Hosts permitidos.
 * @throws LabError no reintentable si no cumple.
 */
function parseDownloadUrl(raw: string, allowedHosts: string[]): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new LabError({ message: "Lab entregó una URL de salida inválida", code: "invalid_output" });
  }
  if (!isSecureUrl(url) || !allowedHosts.includes(url.hostname.toLowerCase())) {
    throw new LabError({ message: `Host de salida no permitido: ${url.hostname}`, code: "invalid_output" });
  }
  return url;
}

/** Error de una descarga: las redirecciones se rechazan (podrían apuntar a una red interna). */
async function downloadError(res: Response): Promise<LabError> {
  if (res.status >= 300 && res.status < 400) return new LabError({ message: "La descarga de Lab intentó redirigir", code: "invalid_output", status: res.status });
  return errorFromResponse(res);
}

/**
 * Lee el cuerpo con tope de bytes.
 * @param res Respuesta.
 * @param max Máximo de bytes.
 * @throws LabError si lo supera.
 */
async function readLimited(res: Response, max: number): Promise<Uint8Array> {
  const tooBig = () => new LabError({ message: `La imagen de Lab supera ${max} bytes`, code: "invalid_output" });
  if (Number(res.headers.get("content-length")) > max) throw tooBig();
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      throw tooBig();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

// --- Generación de imágenes --------------------------------------------------------------

export interface LabImageParams extends LabImageRequest {
  /** Base estable de la llave de idempotencia (la reserva de créditos de Chizpa); sin ella, una aleatoria. */
  idempotencyKey?: string;
  /** Precio máximo (millicréditos de Lab) que respeta el margen de Chizpa; sin él no se aplica la guardia. */
  maxPriceMilli?: number;
}

export interface LabImagesResult {
  jobId: string;
  model: string;
  images: LabDownloaded[];
  reservedMilli: number;
  /** Lo que Lab cobró; `null` si no lo informó. */
  chargedMilli: number | null;
}

/**
 * Llave de idempotencia de la secuencia `n` de una operación. Una repetición de la misma
 * llave devuelve el mismo job (también si falló), así que tras un job fallido se pasa a la
 * secuencia siguiente.
 * @param base Identificador estable (reserva de Chizpa).
 * @param sequence Número de secuencia.
 */
export function labIdempotencyKey(base: string, sequence: number): string {
  const safe = `chizpa:${base}`.replace(/[^A-Za-z0-9._:-]/g, "_").slice(0, KEY_MAX_LENGTH - 6);
  return `${safe}:s${sequence}`;
}

/**
 * Comprueba el precio cotizado contra el máximo que respeta el margen.
 * @param priceMilli Precio de Lab.
 * @param maxPriceMilli Máximo permitido.
 * @throws LabPriceGuardError si lo supera.
 */
function assertPrice(priceMilli: number, maxPriceMilli: number | undefined): void {
  if (maxPriceMilli !== undefined && priceMilli > maxPriceMilli) throw new LabPriceGuardError(priceMilli, maxPriceMilli);
}

/**
 * Genera imágenes con Lab: toma el precio del modelo del catálogo (`priceMilli × count`, guardia de
 * margen), crea el job con una llave derivada de la reserva, espera con backoff y descarga los resultados.
 *
 * Si Lab devuelve un job ya fallido para la llave (repetición tras un reintento de la cola),
 * pasa a la siguiente secuencia sin contar como intento nuevo. Si la descarga falla, el error
 * se propaga y el reintento posterior repite el POST, que devuelve el mismo job (sin regenerar
 * ni cobrar otra vez) y reintenta solo la descarga.
 * @param client Cliente de Lab.
 * @param params Pedido.
 * @param config Reintentos de jobs.
 * @param signal Cancelación.
 * @throws LabError (o su subclase) en cualquier fallo de Lab; `LabModelNotFoundError` si el modelo no
 *   existe; `LabUnavailableError` si Lab no responde; `LabPriceGuardError` si rompe el margen.
 */
export async function generateLabImages(client: LabClient, params: LabImageParams, config: Pick<LabConfig, "maxJobAttempts">, signal?: AbortSignal): Promise<LabImagesResult> {
  const { idempotencyKey = randomUUID(), maxPriceMilli, ...request } = params;
  const unitPriceMilli = (await client.model(request.model, signal)).priceMilli;
  assertPrice(unitPriceMilli * request.count, maxPriceMilli);
  let freshJobs = 0;
  for (let sequence = 0; sequence < MAX_KEY_SEQUENCE; sequence++) {
    const { job: created, replayed } = await client.createImage(request, labIdempotencyKey(idempotencyKey, sequence), signal);
    await guardReserved(client, created, maxPriceMilli, signal);
    const job = TERMINAL.includes(created.status) ? created : await client.waitForJob(created.jobId, signal);
    if (job.status === "succeeded") return collect(client, job, signal);
    const failure = new LabJobFailedError(job);
    if (!failure.retryable) throw failure;
    if (!replayed) freshJobs++;
    if (freshJobs >= config.maxJobAttempts) throw failure;
  }
  throw new LabError({ message: "Lab rechazó todas las secuencias de la llave de idempotencia", code: "job_failed", retryable: true });
}

/**
 * Si el job reservó más que el máximo (el precio cambió tras cotizar), lo cancela y falla.
 * @param client Cliente.
 * @param job Job recién creado.
 * @param maxPriceMilli Máximo permitido.
 * @param signal Cancelación.
 * @throws LabPriceGuardError.
 */
async function guardReserved(client: LabClient, job: LabJob, maxPriceMilli: number | undefined, signal?: AbortSignal): Promise<void> {
  if (maxPriceMilli === undefined || job.reservedMilli <= maxPriceMilli) return;
  await client.cancelJob(job.jobId, signal).catch(() => undefined);
  throw new LabPriceGuardError(job.reservedMilli, maxPriceMilli);
}

/**
 * Descarga las salidas de un job exitoso.
 * @param client Cliente.
 * @param job Job `succeeded`.
 * @param signal Cancelación.
 * @throws LabError si no hay salidas.
 */
async function collect(client: LabClient, job: LabJob, signal?: AbortSignal): Promise<LabImagesResult> {
  const outputs = job.outputs ?? [];
  if (outputs.length === 0) throw new LabError({ message: `El job ${job.jobId} terminó sin imágenes`, code: "no_outputs", retryable: false });
  const images = await Promise.all(outputs.map((output) => client.download(output, signal)));
  return { jobId: job.jobId, model: job.model, images, reservedMilli: job.reservedMilli, chargedMilli: job.chargedMilli };
}
