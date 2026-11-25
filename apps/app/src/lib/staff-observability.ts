import "server-only";
/**
 * Lógica del panel de staff para observabilidad propia: errores agrupados y
 * analítica de producto. Las rutas `/api/staff/observability/*` solo validan la
 * entrada y delegan aquí; el acceso (staff) lo exige cada ruta con `requireStaff`.
 */
import {
  eventCountsByDay,
  eventFunnel,
  getErrorGroup,
  listErrorGroups,
  listEventNames,
  MAX_FUNNEL_STEPS,
  MAX_PAGE_SIZE,
  MAX_RANGE_DAYS,
  PRODUCT_EVENTS,
  setErrorStatus,
} from "@chizpa/observability";
import { ERROR_APPS, ERROR_STATUSES } from "@chizpa/db/schema";
import { z } from "zod";
import { AppError } from "@chizpa/shared";
import { db } from "./db";

const DEFAULT_FUNNEL = [
  PRODUCT_EVENTS.signup,
  PRODUCT_EVENTS.brandCreated,
  PRODUCT_EVENTS.onboardingCompleted,
  PRODUCT_EVENTS.checkoutStarted,
  PRODUCT_EVENTS.subscriptionActivated,
];

const days = z.coerce.number().int().min(1).max(MAX_RANGE_DAYS).default(30);

export const errorListSchema = z.object({
  app: z.enum(ERROR_APPS).optional(),
  status: z.enum(ERROR_STATUSES).optional(),
  search: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});

export const errorStatusSchema = z.strictObject({ status: z.enum(ERROR_STATUSES) });
export const errorIdSchema = z.string().uuid();

export const eventsQuerySchema = z.object({ days, names: z.string().max(1_000).optional() });

export const funnelQuerySchema = z.object({
  days,
  steps: z.string().max(1_000).optional(),
});

/**
 * Convierte una lista separada por comas en nombres no vacíos y sin repetir.
 * @param value Texto `a,b,c` o undefined.
 */
function splitNames(value: string | undefined): string[] {
  return [...new Set((value ?? "").split(",").map((part) => part.trim()).filter(Boolean))];
}

/**
 * Página de errores agrupados según los filtros.
 * @param query Filtros ya validados con `errorListSchema`.
 */
export function staffErrorList(query: z.infer<typeof errorListSchema>) {
  return listErrorGroups(db, query);
}

/**
 * Detalle de un grupo de errores (stack y contexto incluidos).
 * @param id UUID del grupo.
 * @throws AppError NOT_FOUND si no existe.
 */
export async function staffErrorDetail(id: string) {
  const group = await getErrorGroup(db, id);
  if (!group) throw new AppError("NOT_FOUND", "Error no encontrado.");
  return group;
}

/**
 * Cambia el estado de un grupo (abierto, resuelto o ignorado).
 * @param id UUID del grupo.
 * @param status Estado nuevo.
 * @throws AppError NOT_FOUND si no existe.
 */
export async function staffErrorSetStatus(id: string, status: z.infer<typeof errorStatusSchema>["status"]) {
  if (!(await setErrorStatus(db, id, status))) throw new AppError("NOT_FOUND", "Error no encontrado.");
  return staffErrorDetail(id);
}

/**
 * Eventos por día y nombres vistos en el rango.
 * @param query Parámetros validados con `eventsQuerySchema`.
 */
export async function staffEvents(query: z.infer<typeof eventsQuerySchema>) {
  const names = splitNames(query.names);
  const [daily, available] = await Promise.all([
    eventCountsByDay(db, { days: query.days, names: names.length > 0 ? names : undefined }),
    listEventNames(db, query.days),
  ]);
  return { daily, names: available };
}

/**
 * Funnel de conversión por usuario o equipo.
 * @param query Parámetros validados con `funnelQuerySchema`; sin pasos usa el recorrido de alta.
 * @throws AppError VALIDATION si los pasos no son entre 2 y el máximo.
 */
export async function staffFunnel(query: z.infer<typeof funnelQuerySchema>) {
  const steps = splitNames(query.steps);
  const chosen = steps.length > 0 ? steps : DEFAULT_FUNNEL;
  if (chosen.length < 2 || chosen.length > MAX_FUNNEL_STEPS) {
    throw new AppError("VALIDATION", `El funnel necesita entre 2 y ${MAX_FUNNEL_STEPS} pasos.`);
  }
  return { steps: await eventFunnel(db, chosen, { days: query.days }) };
}
