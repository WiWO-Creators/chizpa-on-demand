import { competitorSchema } from "@chizpa/shared";
import { NextResponse } from "next/server";
import { requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { createCompetitor, listCompetitors } from "@/lib/competitors";

type Params = { brandId: string };

/** Competidores seguidos por la marca. */
export const GET = authed<Params>(async ({ params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId);
  return { competitors: await listCompetitors(params.brandId) };
});

/** Agrega un competidor. */
export const POST = authed<Params>(async ({ req, params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId);
  const input = await parseBody(req, competitorSchema);
  return NextResponse.json(await createCompetitor(params.brandId, input), { status: 201 });
});
