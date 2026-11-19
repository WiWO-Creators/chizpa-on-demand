import { z } from "zod";
import { authed, parseBody } from "@/lib/api";
import { assetDetail, assetForUser, bulkUpdate } from "@/lib/library";

type Params = { assetId: string };

const patchSchema = z.object({ isFavourite: z.boolean() });

/** Detalle del asset para el visor. */
export const GET = authed<Params>(async ({ params, session }) => {
  return assetDetail(await assetForUser(session.user.id, params.assetId));
});

/** Marca o desmarca como favorito. */
export const PATCH = authed<Params>(async ({ req, params, session }) => {
  const row = await assetForUser(session.user.id, params.assetId);
  const { isFavourite } = await parseBody(req, patchSchema);
  await bulkUpdate(row.brandId, [row.id], isFavourite ? "favourite" : "unfavourite");
  return { ok: true };
});

/** Envía el asset a la papelera. */
export const DELETE = authed<Params>(async ({ params, session }) => {
  const row = await assetForUser(session.user.id, params.assetId);
  await bulkUpdate(row.brandId, [row.id], "delete");
  return new Response(null, { status: 204 });
});
