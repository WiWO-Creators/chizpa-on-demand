/**
 * Memoria de marca contra Postgres real. La interpretación de búsquedas corre
 * siempre; el resto se omite sin `TEST_DATABASE_URL`.
 */
import { createDb, schema, type Database } from "@chizpa/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMemory, deleteMemory, listMemories, parseMemoryQuery, searchMemories, updateMemory } from "./memories";

const dbUrl = process.env.TEST_DATABASE_URL;

describe("parseMemoryQuery", () => {
  it("separa alternativas OR y palabras obligatorias", () => {
    expect(parseMemoryQuery("newsletter miembros OR socios")).toEqual([["newsletter", "miembros"], ["socios"]]);
    expect(parseMemoryQuery("   ")).toEqual([]);
    expect(parseMemoryQuery("or minúscula")).toEqual([["or", "minúscula"]]);
  });
});

describe.skipIf(!dbUrl)("memorias", () => {
  let db: Database;
  let brandId: string;
  let otherBrandId: string;
  const teamId = crypto.randomUUID();

  beforeAll(async () => {
    db = createDb(dbUrl, { max: 3 });
    await db.insert(schema.organization).values({ id: teamId, name: "Memoria", slug: `memory-${teamId}` });
    const rows = await db.insert(schema.brands).values([{ teamId, name: "Café" }, { teamId, name: "Otra" }]).returning({ id: schema.brands.id });
    [brandId, otherBrandId] = rows.map((row) => row.id) as [string, string];
  });

  afterAll(async () => {
    await db.delete(schema.organization).where(eq(schema.organization.id, teamId));
    await db.$client.end();
  });

  it("guarda, busca por palabras y ámbito, corrige y borra", async () => {
    const members = await createMemory(db, brandId, { memory: "En newsletters llama miembros a los suscriptores", scope: "newsletter" });
    await createMemory(db, brandId, { memory: "Nunca uses fondos negros en imágenes", scope: "image" });
    await createMemory(db, brandId, { memory: "Precio 100% orgánico", scope: "general" });

    expect((await listMemories(db, brandId, { limit: 10, offset: 0 })).map((m) => m.scope)).toEqual(["newsletter", "image", "general"]);
    expect(await searchMemories(db, brandId, { query: "miembros newsletters", limit: 5 })).toHaveLength(1);
    expect(await searchMemories(db, brandId, { query: "miembros OR fondos", limit: 5 })).toHaveLength(2);
    expect(await searchMemories(db, brandId, { query: "100%", limit: 5 })).toHaveLength(1);
    expect(await searchMemories(db, brandId, { query: "_", limit: 5 })).toHaveLength(0);
    expect(await searchMemories(db, brandId, { scope: "image", limit: 5 })).toHaveLength(1);

    const fixed = await updateMemory(db, brandId, members.id, { memory: "En newsletters llama socios a los suscriptores" });
    expect(fixed).toMatchObject({ scope: "newsletter", memory: expect.stringContaining("socios") });
    await expect(updateMemory(db, otherBrandId, members.id, { memory: "x" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(deleteMemory(db, otherBrandId, members.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await deleteMemory(db, brandId, members.id);
    expect(await listMemories(db, brandId, { limit: 10, offset: 0 })).toHaveLength(2);
  });
});
