/**
 * Scheduler de tareas programadas. Cada pasada toma las tareas vencidas y abre
 * por cada una un hilo `scheduled_task` donde el agente ejecuta el prompt a
 * nombre de quien creó la tarea, como si lo hubiera escrito en el chat.
 */
import { schema } from "@chizpa/db";
import { QUEUES, QUEUE_CONCURRENCY, type Queues, type SchedulerJob } from "@chizpa/jobs";
import { captureError, describeJobFailure } from "@chizpa/observability";
import { claimDueTasks, failStuckRuns, finishTaskRun, type ScheduledTaskRow, startTaskRun } from "@chizpa/publishing";
import { appendItem } from "@chizpa/threads";
import { Worker } from "bullmq";
import { and, eq, isNull } from "drizzle-orm";
import type { Redis } from "ioredis";
import { runTurn } from "./agent/run-turn";
import type { AgentDeps } from "./deps";
import { acquireThreadLock } from "./lock";
import { runSeoAutomations, SEO_AUTOMATIONS_PATTERN } from "./seo-automations";
import { writableTeamChecker } from "./write-guard";

const { brands, member, threads } = schema;

/** Cada 15 s: "Ejecutar ya" no espera más que eso. */
export const SCHEDULER_PATTERN = "*/15 * * * * *";
/** Tareas por pasada; el resto queda para la siguiente. */
const CLAIM_BATCH = 10;

/** Motivo registrado cuando el plan del equipo está en solo lectura. */
const READ_ONLY_TASK_ERROR = "El plan del equipo está en solo lectura: reactívalo para que la tarea corra.";

/**
 * Equipo de la marca si quien creó la tarea sigue siendo miembro.
 * @returns `null` si perdió el acceso o la marca se borró.
 */
async function creatorTeam(deps: AgentDeps, task: ScheduledTaskRow): Promise<string | null> {
  if (!task.createdBy) return null;
  const [row] = await deps.db
    .select({ teamId: brands.teamId })
    .from(brands)
    .innerJoin(member, and(eq(member.organizationId, brands.teamId), eq(member.userId, task.createdBy)))
    .where(and(eq(brands.id, task.brandId), isNull(brands.deletedAt)));
  return row?.teamId ?? null;
}

/**
 * Ejecuta una tarea: hilo nuevo, mensaje con el prompt y turno del agente.
 * Registra la ejecución y su resultado; nunca lanza.
 * @param deps Dependencias.
 * @param task Tarea ya reclamada.
 */
export async function executeTask(deps: AgentDeps, task: ScheduledTaskRow): Promise<void> {
  const teamId = await creatorTeam(deps, task);
  if (!teamId || !task.createdBy) {
    const run = await startTaskRun(deps.db, task.id, null);
    await finishTaskRun(deps.db, run.id, "Quien creó la tarea ya no tiene acceso a la marca.");
    return;
  }
  if (!(await writableTeamChecker(deps.db)(teamId))) {
    const run = await startTaskRun(deps.db, task.id, null);
    await finishTaskRun(deps.db, run.id, READ_ONLY_TASK_ERROR);
    return;
  }
  const [thread] = await deps.db
    .insert(threads)
    .values({ brandId: task.brandId, teamId, createdBy: task.createdBy, title: task.name, origin: "scheduled_task" })
    .returning();
  const run = await startTaskRun(deps.db, task.id, thread!.id);
  const lock = await acquireThreadLock(deps.redis, thread!.id);
  const controller = new AbortController();
  deps.runs.set(thread!.id, controller);
  try {
    const item = await appendItem(deps.db, thread!.id, "user_message", { text: task.prompt, attachments: [] });
    const status = await runTurn(deps, { threadId: thread!.id, brandId: task.brandId, userId: task.createdBy, userItemId: item.id }, controller.signal);
    await finishTaskRun(deps.db, run.id, status === "error" ? "El agente terminó con error." : null);
  } catch (error) {
    deps.log.error({ err: error, taskId: task.id }, "la tarea programada falló");
    await finishTaskRun(deps.db, run.id, error instanceof Error ? error.message : "Error desconocido.");
  } finally {
    deps.runs.delete(thread!.id);
    await lock?.release().catch(() => undefined);
  }
}

/**
 * Una pasada: libera ejecuciones colgadas y lanza las tareas vencidas sin
 * esperar a que terminen (un turno puede durar minutos).
 * @param deps Dependencias.
 * @param now Instante de la pasada.
 * @returns Tareas lanzadas.
 */
export async function runSchedulerTick(deps: AgentDeps, now: Date): Promise<number> {
  await failStuckRuns(deps.db, now);
  const due = await claimDueTasks(deps.db, now, CLAIM_BATCH);
  for (const task of due) void executeTask(deps, task);
  return due.length;
}

/**
 * Registra la pasada repetible y el worker que la procesa.
 * @param deps Dependencias.
 * @param queues Colas.
 * @param connection Conexión dedicada para el worker de BullMQ.
 * @returns El worker, para cerrarlo al apagar.
 */
export async function startScheduler(deps: AgentDeps, queues: Queues, connection: Redis): Promise<Worker<SchedulerJob>> {
  await queues.scheduler.upsertJobScheduler("scheduled-tasks", { pattern: SCHEDULER_PATTERN }, { name: "tick", data: { task: "tick" } });
  await queues.scheduler.upsertJobScheduler(
    "seo-automations",
    { pattern: SEO_AUTOMATIONS_PATTERN },
    { name: "seo-automations", data: { task: "seo-automations" } },
  );
  const worker = new Worker<SchedulerJob>(
    QUEUES.scheduler,
    async (job) => {
      if (job.data.task === "seo-automations") {
        const done = await runSeoAutomations(deps, new Date());
        if (done.ideas + done.writing > 0) deps.log.info(done, "automatizaciones SEO");
        return;
      }
      const launched = await runSchedulerTick(deps, new Date());
      if (launched > 0) deps.log.info({ launched }, "tareas programadas lanzadas");
    },
    { connection, concurrency: QUEUE_CONCURRENCY[QUEUES.scheduler] },
  );
  worker.on("failed", (job, error) => {
    const { final, context } = describeJobFailure(worker.name, job, error);
    if (final) void captureError(error, context);
  });
  worker.on("error", (error) => void captureError(error, { queue: worker.name, kind: "worker-error" }));
  return worker;
}
