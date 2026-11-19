import { deleteAdDraft, getAdDraft, saveAdDraft, toAdDraftView } from "@chizpa/publishing";
import { saveAdDraftSchema } from "@chizpa/shared";
import { requireBrandAccess } from "@/lib/access";
import { requireId } from "@/lib/ads";
import { authed, parseBody } from "@/lib/api";
import { db } from "@/lib/db";

type Params = { brandId: string; draftId: string };

/** Borrador del asistente (también sirve para seguir el lanzamiento). */
export const GET = authed<Params>(async ({ params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  const draft = await getAdDraft(db, brand.id, requireId(params.draftId, "Borrador"));
  return { draft: toAdDraftView(draft) };
});

/** Guarda el paso y el estado del asistente. */
export const PUT = authed<Params>(async ({ req, params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  const input = await parseBody(req, saveAdDraftSchema);
  const draft = await saveAdDraft(db, brand.id, requireId(params.draftId, "Borrador"), input);
  return { draft: toAdDraftView(draft) };
});

/** Descarta el progreso del asistente. */
export const DELETE = authed<Params>(async ({ params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  await deleteAdDraft(db, brand.id, requireId(params.draftId, "Borrador"));
  return { ok: true };
});
