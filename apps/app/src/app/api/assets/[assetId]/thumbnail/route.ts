import { AppError } from "@chizpa/shared";
import { NextResponse } from "next/server";
import { authed } from "@/lib/api";
import { assetForUser } from "@/lib/library";
import { storage } from "@/lib/storage";

type Params = { assetId: string };

/**
 * Miniatura estable de un asset para los adjuntos del chat: redirige a la URL
 * firmada vigente de la miniatura (o del original si es una imagen sin ella).
 */
export const GET = authed<Params>(async ({ params, session }) => {
  const row = await assetForUser(session.user.id, params.assetId);
  const key = row.thumbKey ?? (row.assetType === "image" ? row.fileKey : null);
  if (!key || row.deletedAt) throw new AppError("NOT_FOUND", "El asset no tiene miniatura.");
  const response = NextResponse.redirect(await storage().url(key), 302);
  response.headers.set("Cache-Control", "private, max-age=300");
  return response;
});
