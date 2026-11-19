import { getAdsConnection, removeAdsConnection } from "@chizpa/publishing";
import { requireBrandAccess } from "@/lib/access";
import { adsStatus } from "@/lib/ads";
import { authed } from "@/lib/api";
import { db } from "@/lib/db";
import { socialProvider } from "@/lib/social";

type Params = { brandId: string };

/** Conexión de Meta Ads y cuenta publicitaria elegida. */
export const GET = authed<Params>(async ({ params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  return adsStatus(brand.id);
});

/** Desconecta Meta Ads. Las campañas siguen corriendo en Meta. */
export const DELETE = authed<Params>(async ({ params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  const connection = await getAdsConnection(db, brand.id);
  if (connection?.externalAccountId) await socialProvider().disconnect(connection.externalAccountId);
  await removeAdsConnection(db, brand.id);
  return { ok: true };
});
