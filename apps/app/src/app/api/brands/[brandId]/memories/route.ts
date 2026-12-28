import { createMemory, listMemories } from "@chizpa/brand/memories";
import { MEMORY_MAX_PER_BRAND, memoryInputSchema } from "@chizpa/shared";
import { NextResponse } from "next/server";
import { requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { db } from "@/lib/db";

type Params = { brandId: string };

/** Memorias de la marca en orden de creación. */
export const GET = authed<Params>(async ({ params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId);
  return {
    memories: await listMemories(db, params.brandId, {
      limit: MEMORY_MAX_PER_BRAND,
      offset: 0,
    }),
  };
});

/** Guarda una memoria nueva. */
export const POST = authed<Params>(async ({ req, params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId);
  const input = await parseBody(req, memoryInputSchema);
  return NextResponse.json(await createMemory(db, params.brandId, input), {
    status: 201,
  });
});
