import { authed } from "@/lib/api";
import { assetForUser } from "@/lib/library";
import { shareAsset, unshareAsset } from "@/lib/share";
import { AppError } from "@chizpa/shared";

type Params = { assetId: string };

/** Activa (o reutiliza) el enlace público de solo lectura. */
export const POST = authed<Params>(async ({ params, session }) => {
  const row = await assetForUser(session.user.id, params.assetId);
  if (row.deletedAt || row.status !== "ready") throw new AppError("CONFLICT", "Solo se pueden compartir assets listos y fuera de la papelera.");
  return { url: await shareAsset(row) };
});

/** Revoca el enlace: el anterior deja de funcionar. */
export const DELETE = authed<Params>(async ({ params, session }) => {
  await unshareAsset(await assetForUser(session.user.id, params.assetId));
  return new Response(null, { status: 204 });
});
