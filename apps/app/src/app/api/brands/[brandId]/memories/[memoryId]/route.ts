import { deleteMemory, updateMemory } from "@chizpa/brand/memories";
import { AppError, MEMORY_SCOPES, memoryInputSchema } from "@chizpa/shared";
import { z } from "zod";
import { isUuid, requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { db } from "@/lib/db";

type Params = { brandId: string; memoryId: string };

const memoryUpdateSchema = z.object({
  memory: memoryInputSchema.shape.memory,
  scope: z.enum(MEMORY_SCOPES).optional(),
});

/**
 * Valida el id de la memoria antes de consultar.
 * @throws AppError NOT_FOUND si no es un UUID.
 */
function memoryId(params: Params): string {
  if (!isUuid(params.memoryId))
    throw new AppError("NOT_FOUND", "Memoria inexistente.");
  return params.memoryId;
}

/** Corrige el texto o el ámbito de una memoria. */
export const PATCH = authed<Params>(async ({ req, params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId);
  const input = await parseBody(req, memoryUpdateSchema);
  return updateMemory(db, params.brandId, memoryId(params), input);
});

/** Borra una memoria. */
export const DELETE = authed<Params>(async ({ params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId);
  await deleteMemory(db, params.brandId, memoryId(params));
  return new Response(null, { status: 204 });
});
