import { requireBrandAccess } from "@/lib/access";
import { authed } from "@/lib/api";
import { emptyTrash } from "@/lib/library";

type Params = { brandId: string };

/** Borra definitivamente todo lo que está en la papelera de la marca. */
export const POST = authed<Params>(async ({ params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId);
  return { deleted: await emptyTrash(params.brandId) };
});
