/**
 * Tareas programadas: un prompt que el agente ejecuta solo según un cron en la
 * zona de la marca. El estado vive en Postgres; el scheduler del agente toma
 * las vencidas con `SKIP LOCKED` y recalcula la próxima ejecución.
 */
import { type Database, schema } from "@chizpa/db";
import {
  AppError,
  type CreateScheduledTaskInput,
  MAX_ACTIVE_SCHEDULED_TASKS,
  MIN_TASK_INTERVAL_MS,
  type UpdateScheduledTaskInput,
} from "@chizpa/shared";
import { CronExpressionParser } from "cron-parser";
import { and, asc, count, desc, eq, inArray, lt, lte } from "drizzle-orm";

const { scheduledTasks, scheduledTaskRuns } = schema;

export type ScheduledTaskRow = typeof scheduledTasks.$inferSelect;
export type ScheduledTaskRunRow = typeof scheduledTaskRuns.$inferSelect;

/** Ocurrencias que se revisan para validar la frecuencia mínima. */
const INTERVAL_SAMPLES = 50;
/** Tiempo tras el cual una ejecución `running` se da por perdida. */
export const STUCK_RUN_MS = 30 * 60_000;

/**
 * Próxima ejecución del cron estrictamente después de `after`.
 * @param cron Cron de 5 campos.
 * @param timeZone Zona IANA de la marca.
 * @param after Instante de referencia.
 * @throws AppError VALIDATION si el cron no es válido.
 */
export function nextCronRun(cron: string, timeZone: string, after: Date): Date {
  try {
    return CronExpressionParser.parse(cron, { currentDate: after, tz: timeZone }).next().toDate();
  } catch {
    throw new AppError("VALIDATION", "El cron no es válido.", { field: "cronExpression" });
  }
}

/**
 * Valida el cron y que nunca corra más de una vez por hora.
 * @param cron Cron de 5 campos.
 * @param timeZone Zona de la marca.
 * @param now Instante de referencia.
 * @returns La próxima ejecución.
 * @throws AppError VALIDATION si es inválido o demasiado frecuente.
 */
export function validateCron(cron: string, timeZone: string, now: Date): Date {
  const first = nextCronRun(cron, timeZone, now);
  let previous = first;
  for (let i = 1; i < INTERVAL_SAMPLES; i++) {
    const next = nextCronRun(cron, timeZone, previous);
    if (next.getTime() - previous.getTime() < MIN_TASK_INTERVAL_MS) {
      throw new AppError("VALIDATION", "La tarea puede correr como máximo una vez por hora.", { field: "cronExpression" });
    }
    previous = next;
  }
  return first;
}

/**
 * Falla si la marca ya tiene el máximo de tareas activas.
 * @throws AppError QUOTA_EXCEEDED.
 */
async function assertActiveQuota(db: Database, brandId: string): Promise<void> {
  const [row] = await db
    .select({ total: count() })
    .from(scheduledTasks)
    .where(and(eq(scheduledTasks.brandId, brandId), eq(scheduledTasks.status, "active")));
  if ((row?.total ?? 0) >= MAX_ACTIVE_SCHEDULED_TASKS) {
    throw new AppError("QUOTA_EXCEEDED", `Máximo ${MAX_ACTIVE_SCHEDULED_TASKS} tareas activas por marca.`);
  }
}

/**
 * Crea una tarea activa.
 * @param db Base.
 * @param brand Marca y su zona horaria.
 * @param userId Creador; las ejecuciones corren a su nombre.
 * @param input Datos validados.
 * @throws AppError VALIDATION (cron) o QUOTA_EXCEEDED.
 */
export async function createScheduledTask(
  db: Database,
  brand: { id: string; timezone: string },
  userId: string,
  input: CreateScheduledTaskInput,
): Promise<ScheduledTaskRow> {
  const nextRunAt = validateCron(input.cronExpression, brand.timezone, new Date());
  await assertActiveQuota(db, brand.id);
  const [task] = await db
    .insert(scheduledTasks)
    .values({
      brandId: brand.id,
      createdBy: userId,
      name: input.name,
      prompt: input.prompt,
      cronExpression: input.cronExpression,
      timezone: brand.timezone,
      templateId: input.templateId ?? null,
      nextRunAt,
    })
    .returning();
  return task!;
}

/** Tareas de la marca, las más nuevas primero. */
export function listScheduledTasks(db: Database, brandId: string): Promise<ScheduledTaskRow[]> {
  return db.select().from(scheduledTasks).where(eq(scheduledTasks.brandId, brandId)).orderBy(desc(scheduledTasks.createdAt));
}

/**
 * Carga una tarea de la marca.
 * @throws AppError NOT_FOUND.
 */
export async function getScheduledTask(db: Database, brandId: string, taskId: string): Promise<ScheduledTaskRow> {
  const [task] = await db
    .select()
    .from(scheduledTasks)
    .where(and(eq(scheduledTasks.id, taskId), eq(scheduledTasks.brandId, brandId)));
  if (!task) throw new AppError("NOT_FOUND", "Tarea inexistente.");
  return task;
}

/**
 * Próxima ejecución según el estado y el cron resultantes de un cambio.
 * @returns `null` si queda pausada.
 */
function nextRunFor(task: ScheduledTaskRow, input: UpdateScheduledTaskInput, now: Date): Date | null {
  const status = input.status ?? task.status;
  if (status === "paused") return null;
  if (input.cronExpression) return validateCron(input.cronExpression, task.timezone, now);
  if (task.status === "paused" || !task.nextRunAt) return nextCronRun(task.cronExpression, task.timezone, now);
  return task.nextRunAt;
}

/**
 * Edita, pausa o reanuda una tarea con control de revisión.
 * @param db Base.
 * @param brandId Marca.
 * @param taskId Tarea.
 * @param input Cambios y revisión esperada.
 * @throws AppError NOT_FOUND, CONFLICT (revisión vieja), VALIDATION o QUOTA_EXCEEDED.
 */
export async function updateScheduledTask(
  db: Database,
  brandId: string,
  taskId: string,
  input: UpdateScheduledTaskInput,
): Promise<ScheduledTaskRow> {
  const task = await getScheduledTask(db, brandId, taskId);
  if (task.revision !== input.expectedRevision) {
    throw new AppError("CONFLICT", "La tarea cambió mientras la editabas.", { revision: task.revision });
  }
  const now = new Date();
  if (input.status === "active" && task.status === "paused") await assertActiveQuota(db, brandId);
  const [updated] = await db
    .update(scheduledTasks)
    .set({
      name: input.name ?? task.name,
      prompt: input.prompt ?? task.prompt,
      cronExpression: input.cronExpression ?? task.cronExpression,
      status: input.status ?? task.status,
      nextRunAt: nextRunFor(task, input, now),
      revision: task.revision + 1,
      updatedAt: now,
    })
    .where(and(eq(scheduledTasks.id, taskId), eq(scheduledTasks.revision, task.revision)))
    .returning();
  if (!updated) throw new AppError("CONFLICT", "La tarea cambió mientras la editabas.");
  return updated;
}

/**
 * Pide una ejecución inmediata; el scheduler la toma en su próxima pasada y
 * luego retoma el horario normal.
 * @throws AppError NOT_FOUND o CONFLICT si está pausada.
 */
export async function runScheduledTaskNow(db: Database, brandId: string, taskId: string): Promise<ScheduledTaskRow> {
  const task = await getScheduledTask(db, brandId, taskId);
  if (task.status !== "active") throw new AppError("CONFLICT", "Reanuda la tarea para ejecutarla.");
  const now = new Date();
  const [updated] = await db
    .update(scheduledTasks)
    .set({ nextRunAt: now, updatedAt: now })
    .where(eq(scheduledTasks.id, taskId))
    .returning();
  return updated!;
}

/**
 * Borra una tarea y su historial.
 * @throws AppError NOT_FOUND.
 */
export async function deleteScheduledTask(db: Database, brandId: string, taskId: string): Promise<void> {
  const deleted = await db
    .delete(scheduledTasks)
    .where(and(eq(scheduledTasks.id, taskId), eq(scheduledTasks.brandId, brandId)))
    .returning({ id: scheduledTasks.id });
  if (deleted.length === 0) throw new AppError("NOT_FOUND", "Tarea inexistente.");
}

/**
 * Toma las tareas vencidas y adelanta su próxima ejecución en la misma
 * sentencia, así dos schedulers no corren la misma tarea.
 * @param db Base.
 * @param now Instante de la pasada.
 * @param limit Máximo por pasada.
 * @returns Tareas a ejecutar ahora.
 */
export async function claimDueTasks(db: Database, now: Date, limit: number): Promise<ScheduledTaskRow[]> {
  return db.transaction(async (tx) => {
    const due = await tx
      .select()
      .from(scheduledTasks)
      .where(and(eq(scheduledTasks.status, "active"), lte(scheduledTasks.nextRunAt, now)))
      .orderBy(asc(scheduledTasks.nextRunAt))
      .limit(limit)
      .for("update", { skipLocked: true });
    for (const task of due) {
      await tx
        .update(scheduledTasks)
        .set({ nextRunAt: nextCronRun(task.cronExpression, task.timezone, now), lastRunAt: now, updatedAt: now })
        .where(eq(scheduledTasks.id, task.id));
    }
    return due;
  });
}

/** Registra el inicio de una ejecución. */
export async function startTaskRun(db: Database, taskId: string, threadId: string | null): Promise<ScheduledTaskRunRow> {
  const [run] = await db.insert(scheduledTaskRuns).values({ taskId, threadId }).returning();
  return run!;
}

/** Cierra una ejecución con su resultado. */
export async function finishTaskRun(db: Database, runId: string, error: string | null): Promise<void> {
  await db
    .update(scheduledTaskRuns)
    .set({ status: error ? "failed" : "done", error, finishedAt: new Date() })
    .where(eq(scheduledTaskRuns.id, runId));
}

/** Da por fallidas las ejecuciones que quedaron colgadas (por ejemplo, un reinicio). */
export async function failStuckRuns(db: Database, now: Date): Promise<number> {
  const stuck = await db
    .update(scheduledTaskRuns)
    .set({ status: "failed", error: "La ejecución se interrumpió.", finishedAt: now })
    .where(and(eq(scheduledTaskRuns.status, "running"), lt(scheduledTaskRuns.startedAt, new Date(now.getTime() - STUCK_RUN_MS))))
    .returning({ id: scheduledTaskRuns.id });
  return stuck.length;
}

/**
 * Historial de ejecuciones de las tareas de la marca, lo más nuevo primero.
 * @param db Base.
 * @param brandId Marca.
 * @param options Tarea (opcional) y límite.
 */
export async function listTaskRuns(
  db: Database,
  brandId: string,
  options: { taskId?: string; limit: number },
): Promise<(ScheduledTaskRunRow & { taskName: string })[]> {
  const tasks = await db
    .select({ id: scheduledTasks.id, name: scheduledTasks.name })
    .from(scheduledTasks)
    .where(and(eq(scheduledTasks.brandId, brandId), options.taskId ? eq(scheduledTasks.id, options.taskId) : undefined));
  if (tasks.length === 0) return [];
  const names = new Map(tasks.map((task) => [task.id, task.name]));
  const runs = await db
    .select()
    .from(scheduledTaskRuns)
    .where(inArray(scheduledTaskRuns.taskId, [...names.keys()]))
    .orderBy(desc(scheduledTaskRuns.startedAt))
    .limit(options.limit);
  return runs.map((run) => ({ ...run, taskName: names.get(run.taskId) ?? "" }));
}
