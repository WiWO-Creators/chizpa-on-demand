/**
 * Estado del aviso de automatización del calendario contra Postgres real (se
 * omite sin `TEST_DATABASE_URL`).
 */
import { createDb, schema, type Database } from "@chizpa/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getCalendarAutomation } from "./calendar-automation";
import { createScheduledTask, updateScheduledTask } from "./scheduled-tasks";

const dbUrl = process.env.TEST_DATABASE_URL;
const DAY = 86_400_000;

describe.skipIf(!dbUrl)("automatización del calendario", () => {
  let db: Database;
  let brand: { id: string; timezone: string };
  const teamId = crypto.randomUUID();
  const userId = crypto.randomUUID();
  const now = new Date("2026-11-19T12:00:00Z");
  const daysAgo = (days: number) => new Date(now.getTime() - days * DAY);

  beforeAll(async () => {
    db = createDb(dbUrl, { max: 5 });
    await db.insert(schema.user).values({ id: userId, name: "Ana", email: `${userId}@example.com` });
    await db.insert(schema.organization).values({ id: teamId, name: "Calendario", slug: `calendario-${teamId}` });
    const [row] = await db.insert(schema.brands).values({ teamId, name: "Calendario" }).returning();
    brand = { id: row!.id, timezone: row!.timezone };
  });

  afterAll(async () => {
    await db.delete(schema.organization).where(eq(schema.organization.id, teamId));
    await db.delete(schema.user).where(eq(schema.user.id, userId));
    await db.$client.end();
  });

  it("sin nada programado no hay posts ni fechas", async () => {
    expect(await getCalendarAutomation(db, brand.id, "social", now)).toEqual({
      firstScheduledAt: null,
      latestScheduledAt: null,
      hasScheduledPost: false,
      hasContentTask: false,
    });
  });

  it("toma la primera fecha programada y la última ya pasada, ignorando borradores", async () => {
    await db.insert(schema.socialPosts).values([
      { brandId: brand.id, platform: "instagram", status: "published", scheduledAt: daysAgo(10) },
      { brandId: brand.id, platform: "instagram", status: "scheduled", scheduledAt: daysAgo(2) },
      { brandId: brand.id, platform: "instagram", status: "scheduled", scheduledAt: daysAgo(-3) },
      { brandId: brand.id, platform: "instagram", status: "needs_review", scheduledAt: daysAgo(20) },
    ]);
    expect(await getCalendarAutomation(db, brand.id, "social", now)).toEqual({
      firstScheduledAt: daysAgo(10).toISOString(),
      latestScheduledAt: daysAgo(2).toISOString(),
      hasScheduledPost: true,
      hasContentTask: false,
    });
    expect((await getCalendarAutomation(db, brand.id, "seo", now)).hasScheduledPost).toBe(false);
  });

  it("detecta la tarea semanal activa de su plantilla", async () => {
    const task = await createScheduledTask(db, brand, userId, {
      name: "Posts semanales",
      prompt: "Crea los posts de la próxima semana.",
      cronExpression: "0 9 * * 1",
      templateId: "weekly-social",
    });
    expect((await getCalendarAutomation(db, brand.id, "social", now)).hasContentTask).toBe(true);
    expect((await getCalendarAutomation(db, brand.id, "seo", now)).hasContentTask).toBe(false);
    await updateScheduledTask(db, brand.id, task.id, { expectedRevision: 1, status: "paused" });
    expect((await getCalendarAutomation(db, brand.id, "social", now)).hasContentTask).toBe(false);
  });
});
