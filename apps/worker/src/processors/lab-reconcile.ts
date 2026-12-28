/**
 * Operación de WiwoLab como proveedor de imágenes: reconciliación diaria del ledger de Lab
 * contra `provider_costs` (`lab-reconcile`) y vigilancia horaria del saldo (`lab-balance-check`).
 * Solo actúan con Lab activo (`IMAGE_MODEL=lab:*`, `LAB_API_URL` y `LAB_API_KEY`); si no, no hacen nada.
 * Nunca modifican créditos: solo detectan y avisan a observabilidad (ver doc 20 §2.3 y doc 17).
 */
import { createLabClient, type LabClient, labConfig, type LabUsageLine } from "@chizpa/ai";
import { type Database, schema } from "@chizpa/db";
import { captureError } from "@chizpa/observability";
import { and, eq, gte, isNotNull, lte } from "drizzle-orm";
import type { WorkerDeps } from "../deps";

type Env = Record<string, string | undefined>;

const LAB_PROVIDER = "lab";
const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;
/** Cuántos casos de ejemplo viajan en el contexto de cada alerta. */
const SAMPLE_LIMIT = 20;

const DEFAULT_WINDOW_HOURS = 48;
const DEFAULT_GRACE_MINUTES = 60;
const DEFAULT_PAGE_SIZE = 200;
const DEFAULT_MAX_PAGES = 50;
const DEFAULT_TOLERANCE_MILLI = 0;
/** 500 créditos de Lab (≈ US$4,4 con el supuesto de LAB_CREDIT_USD): unas 125 imágenes de 4 créditos. [S] */
const DEFAULT_BALANCE_ALERT_MILLI = 500_000;

/** Función que avisa a observabilidad (inyectable en pruebas). */
export type LabReport = (error: Error, context: Record<string, unknown>) => Promise<void>;

/** Parámetros operativos de la reconciliación y del saldo, todos desde el entorno. */
export interface LabOpsConfig {
  /** Horas hacia atrás que cubre cada reconciliación. */
  windowHours: number;
  /** Margen en minutos: lo más reciente puede estar en vuelo y no se juzga todavía. */
  graceMinutes: number;
  /** Líneas pedidas por página de `GET /usage`. */
  pageSize: number;
  /** Tope de páginas por corrida (acota la memoria y la duración). */
  maxPages: number;
  /** Diferencia aceptada entre el cobro de Lab y el registrado, en milésimas de crédito de Lab. */
  toleranceMilli: number;
  /** Saldo disponible de Lab bajo el cual se alerta; 0 desactiva la alerta. */
  balanceAlertMilli: number;
}

/**
 * Lee un entero positivo de una variable.
 * @param value Texto.
 * @param fallback Valor si falta o es inválido.
 */
function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return value?.trim() && Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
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

/**
 * Parámetros operativos de Lab desde el entorno.
 * @param env Variables (por defecto `process.env`).
 * @returns Configuración con valores por defecto para lo ausente o inválido.
 */
export function labOpsConfig(env: Env = process.env): LabOpsConfig {
  return {
    windowHours: positiveInt(env.LAB_RECONCILE_WINDOW_HOURS, DEFAULT_WINDOW_HOURS),
    graceMinutes: positiveInt(env.LAB_RECONCILE_GRACE_MINUTES, DEFAULT_GRACE_MINUTES),
    pageSize: positiveInt(env.LAB_RECONCILE_PAGE_SIZE, DEFAULT_PAGE_SIZE),
    maxPages: positiveInt(env.LAB_RECONCILE_MAX_PAGES, DEFAULT_MAX_PAGES),
    toleranceMilli: nonNegativeInt(env.LAB_RECONCILE_TOLERANCE_MILLI, DEFAULT_TOLERANCE_MILLI),
    balanceAlertMilli: nonNegativeInt(env.LAB_BALANCE_ALERT_MILLI, DEFAULT_BALANCE_ALERT_MILLI),
  };
}

/**
 * Indica si Lab es el proveedor de imágenes activo y tiene credenciales.
 * @param env Variables (por defecto `process.env`).
 */
export function isLabActive(env: Env = process.env): boolean {
  return Boolean(env.IMAGE_MODEL?.startsWith("lab:") && env.LAB_API_URL?.trim() && env.LAB_API_KEY?.trim());
}

/** Fila de `provider_costs` de Lab relevante para comparar. */
export interface LabCostRow {
  externalJobId: string;
  externalCostMilli: number | null;
  outcome: schema.ProviderCostOutcome;
  createdAt: Date;
}

/** Cobro de Lab sin fila equivalente en Chizpa. */
export interface LabLeak {
  jobId: string;
  externalRef: string | null;
  chargedMilli: number;
}

/** Fila de Chizpa cuyo job Lab no cobró. */
export interface LabOrphan {
  jobId: string;
  recordedMilli: number;
}

/** Cobro de Lab distinto del registrado en Chizpa. */
export interface LabMismatch {
  jobId: string;
  externalRef: string | null;
  chargedMilli: number;
  recordedMilli: number;
}

/** Resultado de comparar los dos ledgers. */
export interface LabComparison {
  leaks: LabLeak[];
  orphans: LabOrphan[];
  mismatches: LabMismatch[];
}

/** Rango que se juzga: `from` inclusive, `to` inclusive (ya descontado el margen de vuelo). */
export interface LabRange {
  from: Date;
  to: Date;
}

/** `true` si la línea de Lab representa un cobro efectivo. */
function isCharged(line: LabUsageLine): line is LabUsageLine & { chargedMilli: number } {
  return line.chargedMilli !== null && line.chargedMilli > 0;
}

/** Elige una fila por job: la exitosa si existe (un reintento puede haber dejado también una fallida). */
function indexRowsByJob(rows: LabCostRow[]): Map<string, LabCostRow> {
  const byJob = new Map<string, LabCostRow>();
  for (const row of rows) {
    const current = byJob.get(row.externalJobId);
    if (!current || (current.outcome !== "succeeded" && row.outcome === "succeeded")) byJob.set(row.externalJobId, row);
  }
  return byJob;
}

/** `true` si `date` cae dentro del rango. */
function inRange(date: Date, range: LabRange): boolean {
  return date >= range.from && date <= range.to;
}

/**
 * Compara las líneas de uso de Lab con las filas de `provider_costs` por id de job.
 * - Fuga: Lab cobró y Chizpa no tiene fila (solo líneas creadas dentro del rango).
 * - Huérfano: Chizpa registró un cobro y Lab no cobró ese job (solo filas dentro del rango).
 * - Diferencia: ambos tienen el job pero el monto difiere más que la tolerancia.
 * @param lines Líneas de Lab (pueden incluir un margen previo al rango para casar filas del borde).
 * @param rows Filas de Chizpa con `externalJobId`.
 * @param range Rango que se juzga.
 * @param toleranceMilli Diferencia aceptada.
 * @param canJudgeOrphans `false` si la lista de Lab está truncada: ausencia no prueba nada.
 * @returns Discrepancias encontradas.
 */
export function compareLabLedgers(lines: LabUsageLine[], rows: LabCostRow[], range: LabRange, toleranceMilli: number, canJudgeOrphans = true): LabComparison {
  const rowsByJob = indexRowsByJob(rows);
  const linesByJob = new Map(lines.map((line) => [line.jobId, line]));
  const result: LabComparison = { leaks: [], orphans: [], mismatches: [] };
  for (const line of lines) {
    if (!isCharged(line) || !inRange(new Date(line.createdAt), range)) continue;
    const row = rowsByJob.get(line.jobId);
    if (!row) {
      result.leaks.push({ jobId: line.jobId, externalRef: line.externalRef, chargedMilli: line.chargedMilli });
      continue;
    }
    const recordedMilli = row.externalCostMilli ?? 0;
    if (Math.abs(line.chargedMilli - recordedMilli) > toleranceMilli) {
      result.mismatches.push({ jobId: line.jobId, externalRef: line.externalRef, chargedMilli: line.chargedMilli, recordedMilli });
    }
  }
  if (!canJudgeOrphans) return result;
  for (const [jobId, row] of rowsByJob) {
    const recordedMilli = row.externalCostMilli ?? 0;
    const line = linesByJob.get(jobId);
    if (recordedMilli > 0 && inRange(row.createdAt, range) && (!line || !isCharged(line))) result.orphans.push({ jobId, recordedMilli });
  }
  return result;
}

/** Líneas de uso de Lab de una ventana, y si hubo más de las que se leyeron. */
export interface LabUsageFetch {
  lines: LabUsageLine[];
  truncated: boolean;
}

/**
 * Lee el uso de Lab de una ventana, paginado por cursor y acotado por `maxPages`.
 * @param client Cliente de Lab.
 * @param from Inicio de la ventana.
 * @param to Fin de la ventana.
 * @param config Tamaño y tope de páginas.
 * @param signal Cancelación opcional.
 * @returns Líneas leídas; `truncated` si quedaron páginas sin leer.
 * @throws LabError si la API falla.
 */
export async function fetchLabUsage(client: Pick<LabClient, "usage">, from: Date, to: Date, config: Pick<LabOpsConfig, "pageSize" | "maxPages">, signal?: AbortSignal): Promise<LabUsageFetch> {
  const lines: LabUsageLine[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < config.maxPages; page += 1) {
    const result = await client.usage({ from: from.toISOString(), to: to.toISOString(), limit: config.pageSize, cursor }, signal);
    lines.push(...result.data);
    if (!result.nextCursor) return { lines, truncated: false };
    cursor = result.nextCursor;
  }
  return { lines, truncated: true };
}

/**
 * Filas de `provider_costs` de Lab con id de job desde un instante.
 * @param db Conexión.
 * @param from Instante inicial (inclusive).
 * @param to Instante final (inclusive).
 */
async function loadLabCostRows(db: Database, from: Date, to: Date): Promise<LabCostRow[]> {
  const { providerCosts } = schema;
  const rows = await db
    .select({ externalJobId: providerCosts.externalJobId, externalCostMilli: providerCosts.externalCostMilli, outcome: providerCosts.outcome, createdAt: providerCosts.createdAt })
    .from(providerCosts)
    .where(and(eq(providerCosts.provider, LAB_PROVIDER), isNotNull(providerCosts.externalJobId), gte(providerCosts.createdAt, from), lte(providerCosts.createdAt, to)));
  return rows.map((row) => ({ ...row, externalJobId: row.externalJobId as string }));
}

/** Datos de una alerta de discrepancias. */
interface LabAlert {
  message: string;
  count: number;
  samples: unknown[];
}

/**
 * Avisa a observabilidad una alerta por tipo de discrepancia. El mensaje es fijo por tipo
 * para que agrupe en una sola huella; los casos van en el contexto, acotados.
 * @param report Función de aviso.
 * @param alerts Alertas con casos.
 * @param context Datos comunes (ventana).
 */
async function reportAlerts(report: LabReport, alerts: LabAlert[], context: Record<string, unknown>): Promise<void> {
  for (const alert of alerts) {
    if (alert.count === 0) continue;
    await report(new Error(alert.message), { source: "lab-reconcile", ...context, count: alert.count, samples: alert.samples.slice(0, SAMPLE_LIMIT) });
  }
}

/** Resultado de una reconciliación. */
export interface LabReconcileResult extends LabComparison {
  truncated: boolean;
  linesRead: number;
  rowsRead: number;
}

/**
 * Reconcilia el ledger de Lab con `provider_costs` para las últimas `windowHours`, dejando
 * un margen reciente sin juzgar (jobs en vuelo) y un margen previo solo para casar filas.
 * Avisa a observabilidad por cada tipo de discrepancia; no modifica datos.
 * @param db Conexión.
 * @param client Cliente de Lab.
 * @param config Parámetros operativos.
 * @param report Aviso a observabilidad.
 * @param now Instante de referencia.
 * @param signal Cancelación opcional.
 * @returns Discrepancias y totales leídos.
 * @throws LabError si Lab no responde.
 */
export async function reconcileLab(db: Database, client: Pick<LabClient, "usage">, config: LabOpsConfig, report: LabReport, now: Date, signal?: AbortSignal): Promise<LabReconcileResult> {
  const graceMs = config.graceMinutes * MS_PER_MINUTE;
  const range: LabRange = { from: new Date(now.getTime() - config.windowHours * MS_PER_HOUR), to: new Date(now.getTime() - graceMs) };
  const fetchFrom = new Date(range.from.getTime() - graceMs);
  const usage = await fetchLabUsage(client, fetchFrom, now, config, signal);
  const rows = await loadLabCostRows(db, fetchFrom, now);
  const comparison = compareLabLedgers(usage.lines, rows, range, config.toleranceMilli, !usage.truncated);
  const window = { windowFrom: range.from.toISOString(), windowTo: range.to.toISOString() };
  await reportAlerts(
    report,
    [
      { message: "Lab cobró jobs que Chizpa no registró (fuga)", count: comparison.leaks.length, samples: comparison.leaks },
      { message: "Chizpa registró costos de Lab que Lab no cobró (huérfano)", count: comparison.orphans.length, samples: comparison.orphans },
      { message: "El monto cobrado por Lab difiere del registrado en Chizpa", count: comparison.mismatches.length, samples: comparison.mismatches },
      { message: "Reconciliación de Lab incompleta: se agotó el tope de páginas de uso", count: usage.truncated ? 1 : 0, samples: [{ maxPages: config.maxPages, pageSize: config.pageSize }] },
    ],
    window,
  );
  return { ...comparison, truncated: usage.truncated, linesRead: usage.lines.length, rowsRead: rows.length };
}

/** Resultado de la revisión de saldo. */
export interface LabBalanceResult {
  low: boolean;
  availableMilli: number;
}

/**
 * Consulta el saldo de Lab y alerta si el disponible baja del umbral.
 * @param client Cliente de Lab.
 * @param thresholdMilli Umbral en milésimas de crédito de Lab; 0 no alerta.
 * @param report Aviso a observabilidad.
 * @param signal Cancelación opcional.
 * @returns Saldo disponible y si quedó bajo el umbral.
 * @throws LabError si Lab no responde.
 */
export async function checkLabBalance(client: Pick<LabClient, "balance">, thresholdMilli: number, report: LabReport, signal?: AbortSignal): Promise<LabBalanceResult> {
  const balance = await client.balance(signal);
  const low = thresholdMilli > 0 && balance.availableMilli < thresholdMilli;
  if (low) {
    await report(new Error("Saldo de Lab bajo el umbral de alerta"), {
      source: "lab-balance-check",
      availableMilli: balance.availableMilli,
      balanceMilli: balance.balanceMilli,
      heldMilli: balance.heldMilli,
      thresholdMilli,
    });
  }
  return { low, availableMilli: balance.availableMilli };
}

/**
 * Tarea `lab-reconcile`. No hace nada con Lab apagado.
 * @param deps Dependencias del worker.
 * @param env Variables (por defecto `process.env`).
 * @param now Instante de referencia.
 * @param report Aviso a observabilidad (por defecto el de la instancia del proceso).
 * @returns Cantidad de discrepancias detectadas (0 con Lab apagado).
 */
export async function runLabReconcile(deps: Pick<WorkerDeps, "db" | "log">, env: Env = process.env, now = new Date(), report: LabReport = captureError): Promise<number> {
  if (!isLabActive(env)) return 0;
  const result = await reconcileLab(deps.db, createLabClient(labConfig(env)), labOpsConfig(env), report, now);
  deps.log.info({ leaks: result.leaks.length, orphans: result.orphans.length, mismatches: result.mismatches.length, truncated: result.truncated, linesRead: result.linesRead, rowsRead: result.rowsRead }, "reconciliación de Lab");
  return result.leaks.length + result.orphans.length + result.mismatches.length;
}

/**
 * Tarea `lab-balance-check`. No hace nada con Lab apagado.
 * @param deps Dependencias del worker.
 * @param env Variables (por defecto `process.env`).
 * @param report Aviso a observabilidad (por defecto el de la instancia del proceso).
 * @returns 1 si el saldo quedó bajo el umbral, 0 si está bien o Lab está apagado.
 */
export async function runLabBalanceCheck(deps: Pick<WorkerDeps, "log">, env: Env = process.env, report: LabReport = captureError): Promise<number> {
  if (!isLabActive(env)) return 0;
  const result = await checkLabBalance(createLabClient(labConfig(env)), labOpsConfig(env).balanceAlertMilli, report);
  deps.log.info({ availableMilli: result.availableMilli, low: result.low }, "saldo de Lab");
  return result.low ? 1 : 0;
}
