import { getAdsConnection, selectAdAccount } from "@chizpa/publishing";
import { AppError, selectAdAccountSchema } from "@chizpa/shared";
import { MANAGER_ROLES, requireBrandAccess } from "@/lib/access";
import { adsProvider, toAdAccountView } from "@/lib/ads";
import { authed, parseBody } from "@/lib/api";
import { db } from "@/lib/db";

type Params = { brandId: string };

/** Elige la cuenta publicitaria entre las que alcanza la conexión. */
export const PUT = authed<Params>(async ({ req, params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId, MANAGER_ROLES);
  const { adAccountId } = await parseBody(req, selectAdAccountSchema);
  const connection = await getAdsConnection(db, brand.id);
  if (!connection?.externalAccountId || connection.status !== "connected") throw new AppError("CONFLICT", "Conecta Meta Ads para continuar.");
  const options = await adsProvider().listAdAccounts(connection.externalAccountId);
  const info = options.find((option) => option.id === adAccountId);
  if (!info) throw new AppError("NOT_FOUND", "Cuenta publicitaria no encontrada.");
  const account = await selectAdAccount(db, brand.id, connection.id, info);
  return { adAccount: toAdAccountView(account) };
});
