import { authed } from "@/lib/api";
import { assetForUser, bulkUpdate } from "@/lib/library";

type Params = { assetId: string };

/** Saca el asset de la papelera. */
export const POST = authed<Params>(async ({ params, session }) => {
  const row = await assetForUser(session.user.id, params.assetId);
  await bulkUpdate(row.brandId, [row.id], "restore");
  return { ok: true };
});
