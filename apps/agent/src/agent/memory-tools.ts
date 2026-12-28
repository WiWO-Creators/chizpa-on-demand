/**
 * Herramientas de memoria de marca: preferencias duraderas por ámbito que el
 * agente guarda solo cuando son estables y específicas.
 */
import { createMemory, deleteMemory, listMemories, searchMemories, updateMemory } from "@chizpa/brand/memories";
import { MEMORY_MAX_CHARS, MEMORY_SCOPES, memoryInputSchema, memorySearchSchema } from "@chizpa/shared";
import { tool, type ToolSet } from "ai";
import { z } from "zod";
import { domainResult, type TurnContext } from "./tools";

/**
 * Tools CRUD de la memoria de la marca del turno.
 * @param ctx Contexto del turno.
 */
export function memoryTools(ctx: TurnContext): ToolSet {
  const { db } = ctx.deps;
  const brandId = ctx.brand.id;
  return {
    save_brand_memory: tool({
      description:
        "Guarda una preferencia duradera y específica de la marca (por ejemplo «en newsletters, llama miembros a los suscriptores»). No guardes pedidos puntuales ni datos que ya están en el Brand DNA.",
      inputSchema: memoryInputSchema,
      execute: (input) => domainResult(async () => ({ status: "saved", memory: await createMemory(db, brandId, input) })),
    }),
    search_brand_memories: tool({
      description: "Busca memorias guardadas. Las palabras separadas por espacio deben aparecer todas; usa OR para alternativas.",
      inputSchema: memorySearchSchema,
      execute: async (input) => ({ memories: await searchMemories(db, brandId, input) }),
    }),
    list_brand_memories: tool({
      description: "Lista las memorias guardadas en orden de creación.",
      inputSchema: z.object({ limit: z.number().int().min(1).max(50).default(20), offset: z.number().int().min(0).default(0) }),
      execute: async (page) => ({ memories: await listMemories(db, brandId, page) }),
    }),
    update_brand_memory: tool({
      description: "Corrige una memoria existente por id.",
      inputSchema: z.object({ id: z.uuid(), memory: z.string().trim().min(1).max(MEMORY_MAX_CHARS), scope: z.enum(MEMORY_SCOPES).optional() }),
      execute: ({ id, ...input }) => domainResult(async () => ({ status: "updated", memory: await updateMemory(db, brandId, id, input) })),
    }),
    delete_brand_memory: tool({
      description: "Borra una memoria por id cuando el usuario lo pide o quedó obsoleta.",
      inputSchema: z.object({ id: z.uuid() }),
      execute: ({ id }) =>
        domainResult(async () => {
          await deleteMemory(db, brandId, id);
          return { status: "deleted", id };
        }),
    }),
  };
}
