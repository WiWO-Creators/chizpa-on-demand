import {
  getSeoConnection,
  publicSeoConnection,
  removeSeoConnection,
  saveSeoConnection,
} from "@chizpa/publishing";
import { seoConnectionSchema } from "@chizpa/shared";
import { MANAGER_ROLES, requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { db } from "@/lib/db";
import { prepareSeoConnection } from "@/lib/seo";

type Params = { brandId: string };

/** Conexión del blog de la marca (sin secretos). */
export const GET = authed<Params>(async ({ params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  const connection = await getSeoConnection(db, brand.id);
  return { connection: connection ? publicSeoConnection(connection) : null };
});

/**
 * Conecta o reemplaza el blog. Verifica credenciales antes de guardar y
 * devuelve una sola vez el secreto del webhook si se generó.
 */
export const PUT = authed<Params>(async ({ req, params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId, MANAGER_ROLES);
  const input = await parseBody(req, seoConnectionSchema);
  const existing = await getSeoConnection(db, brand.id);
  const { sealed, webhookSecret } = await prepareSeoConnection(input, existing);
  const saved = await saveSeoConnection(db, brand.id, sealed);
  return { connection: publicSeoConnection(saved), webhookSecret };
});

/** Desconecta el blog. */
export const DELETE = authed<Params>(async ({ params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId, MANAGER_ROLES);
  await removeSeoConnection(db, brand.id);
  return { ok: true };
});
