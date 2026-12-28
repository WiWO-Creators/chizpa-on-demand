/**
 * Integración contra Postgres real: orden de ítems y widgets de assets.
 * Se omite sin `TEST_DATABASE_URL`.
 */
import { createDb, schema, type Database } from "@chizpa/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appendItem, itemsAfter, updateAssetInWidget } from "./index";

const dbUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!dbUrl)("threads", () => {
  let db: Database;
  let threadId: string;
  const teamId = crypto.randomUUID();
  const userId = `user-${crypto.randomUUID()}`;

  beforeAll(async () => {
    db = createDb(dbUrl, { max: 5 });
    await db.insert(schema.user).values({ id: userId, name: "Hilos", email: `${userId}@test.chizpa.dev` });
    await db.insert(schema.organization).values({ id: teamId, name: "Hilos", slug: `threads-${teamId}` });
    const [brand] = await db.insert(schema.brands).values({ teamId, name: "Hilos" }).returning({ id: schema.brands.id });
    const [thread] = await db.insert(schema.threads).values({ brandId: brand!.id, teamId, createdBy: userId }).returning({ id: schema.threads.id });
    threadId = thread!.id;
  });

  afterAll(async () => {
    await db.delete(schema.organization).where(eq(schema.organization.id, teamId));
    await db.delete(schema.user).where(eq(schema.user.id, userId));
    await db.$client.end();
  });

  it("asigna seq consecutivos sin repetir aunque se escriba en paralelo", async () => {
    await Promise.all(Array.from({ length: 8 }, (_, i) => appendItem(db, threadId, "user_message", { text: `m${i}`, attachments: [] })));
    const items = await itemsAfter(db, threadId);
    expect(items.map((item) => item.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect((await itemsAfter(db, threadId, 6)).map((item) => item.seq)).toEqual([7, 8]);
  });

  it("rechaza ítems de un hilo inexistente", async () => {
    await expect(appendItem(db, crypto.randomUUID(), "user_message", { text: "x", attachments: [] })).rejects.toThrow();
  });

  it("cierra el widget solo cuando todos los assets se asientan", async () => {
    const [a, b] = [crypto.randomUUID(), crypto.randomUUID()];
    const widget = await appendItem(
      db,
      threadId,
      "widget",
      { widget: { kind: "asset.preview", assets: [{ id: a, type: "image", status: "pending" }, { id: b, type: "image", status: "pending" }] } },
      "in_progress",
    );
    const [first, second] = await Promise.all([
      updateAssetInWidget(db, widget.id, { id: a, type: "image", status: "ready" }),
      updateAssetInWidget(db, widget.id, { id: b, type: "image", status: "failed" }),
    ]);
    const last = [first, second].find((item) => item?.status === "done");
    expect(last?.payload).toMatchObject({ widget: { assets: [{ status: "ready" }, { status: "failed" }] } });
    expect(await updateAssetInWidget(db, crypto.randomUUID(), { id: a, type: "image", status: "ready" })).toBeNull();
  });
});
