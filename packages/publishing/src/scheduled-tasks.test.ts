/**
 * Cron de las tareas programadas y su ciclo de vida contra Postgres real (este
 * último se omite sin `TEST_DATABASE_URL`).
 */
import { createDb, schema, type Database } from "@chizpa/db";
import { MAX_ACTIVE_SCHEDULED_TASKS } from "@chizpa/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  claimDueTasks,
  createScheduledTask,
  deleteScheduledTask,
  failStuckRuns,
  finishTaskRun,
  listTaskRuns,
  nextCronRun,
  runScheduledTaskNow,
  startTaskRun,
  STUCK_RUN_MS,
  updateScheduledTask,
  validateCron,
} from "./scheduled-tasks";

const dbUrl = process.env.TEST_DATABASE_URL;
const TZ = "America/Santiago";

describe("cron de tareas", () => {
  it("calcula la próxima ejecución en la zona de la marca", () => {
    const after = new Date("2026-11-16T12:00:00Z"); // lunes 09:00 en Santiago (UTC-3)
    expect(nextCronRun("0 9 * * 1", TZ, after).toISOString()).toBe("2026-11-23T12:00:00.000Z");
    expect(nextCronRun("0 10 * * 3", TZ, after).toISOString()).toBe("2026-11-18T13:00:00.000Z");
  });

  it("rechaza crons inválidos y más frecuentes que una vez por hora", () => {
    const now = new Date("2026-11-16T12:00:00Z");
    expect(() => validateCron("no es cron", TZ, now)).toThrow(expect.objectContaining({ code: "VALIDATION" }));
    expect(() => validateCron("*/30 * * * *", TZ, now)).toThrow(/una vez por hora/);
    expect(() => validateCron("0,30 9 * * 1", TZ, now)).toThrow(/una vez por hora/);
    expect(validateCron("0 * * * *", TZ, now).toISOString()).toBe("2026-11-16T13:00:00.000Z");
  });
});

describe.skipIf(!dbUrl)("tareas programadas", () => {
  let db: Database;
  let brand: { id: string; timezone: string };
  const teamId = crypto.randomUUID();
  const userId = crypto.randomUUID();
  const input = { name: "Posts semanales", prompt: "Crea los posts de la semana.", cronExpression: "0 9 * * 1" };

  beforeAll(async () => {
    db = createDb(dbUrl, { max: 5 });
    await db.insert(schema.user).values({ id: userId, name: "Ana", email: `${userId}@example.com` });
    await db.insert(schema.organization).values({ id: teamId, name: "Tareas", slug: `tareas-${teamId}` });
    const [row] = await db.insert(schema.brands).values({ teamId, name: "Tareas" }).returning();
    brand = { id: row!.id, timezone: row!.timezone };
  });

  afterAll(async () => {
    await db.delete(schema.organization).where(eq(schema.organization.id, teamId));
    await db.delete(schema.user).where(eq(schema.user.id, userId));
    await db.$client.end();
  });

  it("crea, pausa, reanuda con control de revisión y ejecuta ya", async () => {
    const task = await createScheduledTask(db, brand, userId, input);
    expect(task).toMatchObject({ status: "active", revision: 1, timezone: brand.timezone });
    expect(task.nextRunAt!.getTime()).toBeGreaterThan(Date.now());

    const paused = await updateScheduledTask(db, brand.id, task.id, { expectedRevision: 1, status: "paused" });
    expect(paused).toMatchObject({ status: "paused", revision: 2, nextRunAt: null });
    await expect(updateScheduledTask(db, brand.id, task.id, { expectedRevision: 1, name: "Otro" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(runScheduledTaskNow(db, brand.id, task.id)).rejects.toMatchObject({ code: "CONFLICT" });

    const resumed = await updateScheduledTask(db, brand.id, task.id, { expectedRevision: 2, status: "active", cronExpression: "0 10 * * 3" });
    expect(resumed).toMatchObject({ status: "active", revision: 3, cronExpression: "0 10 * * 3" });
    expect(resumed.nextRunAt).not.toBeNull();

    await runScheduledTaskNow(db, brand.id, task.id);
    const now = new Date(Date.now() + 1_000);
    const [claimed, again] = [await claimDueTasks(db, now, 10), await claimDueTasks(db, now, 10)];
    expect(claimed.map((row) => row.id)).toContain(task.id);
    expect(again.map((row) => row.id)).not.toContain(task.id);

    const [stored] = await db.select().from(schema.scheduledTasks).where(eq(schema.scheduledTasks.id, task.id));
    expect(stored!.nextRunAt!.getTime()).toBeGreaterThan(now.getTime());
    expect(stored!.lastRunAt).not.toBeNull();
    await deleteScheduledTask(db, brand.id, task.id);
    await expect(deleteScheduledTask(db, brand.id, task.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("registra ejecuciones y da por fallidas las colgadas", async () => {
    const task = await createScheduledTask(db, brand, userId, input);
    const ok = await startTaskRun(db, task.id, null);
    await finishTaskRun(db, ok.id, null);
    const stuck = await startTaskRun(db, task.id, null);
    expect(await failStuckRuns(db, new Date(Date.now() + STUCK_RUN_MS + 1_000))).toBeGreaterThanOrEqual(1);

    const runs = await listTaskRuns(db, brand.id, { taskId: task.id, limit: 10 });
    expect(runs.map((run) => [run.id, run.status, run.taskName])).toEqual(
      expect.arrayContaining([
        [ok.id, "done", input.name],
        [stuck.id, "failed", input.name],
      ]),
    );
    await deleteScheduledTask(db, brand.id, task.id);
  });

  it("limita las tareas activas por marca", async () => {
    for (let i = 0; i < MAX_ACTIVE_SCHEDULED_TASKS; i++) await createScheduledTask(db, brand, userId, input);
    await expect(createScheduledTask(db, brand, userId, input)).rejects.toMatchObject({ code: "QUOTA_EXCEEDED" });
    await db.delete(schema.scheduledTasks).where(eq(schema.scheduledTasks.brandId, brand.id));
    // Muchas inserciones secuenciales: bajo `npm run check` en paralelo supera los 5 s por defecto.
  }, 20_000);
});
