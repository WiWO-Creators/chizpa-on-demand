import { getAdsConnection, refreshAdAccount } from "@chizpa/publishing";
import { type AdAccountOption, AppError } from "@chizpa/shared";
import { requireBrandAccess } from "@/lib/access";
import { adsProvider, toAdAccountView } from "@/lib/ads";
import { authed } from "@/lib/api";
import { db } from "@/lib/db";

type Params = { brandId: string };

/**
 * Cuentas publicitarias que alcanza la conexión. También refresca la cuenta
 * elegida (facturación y mínimo diario): es el «Volver a comprobar» del asistente.
 */
export const GET = authed<Params>(async ({ params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  const connection = await getAdsConnection(db, brand.id);
  if (!connection?.externalAccountId || connection.status !== "connected") throw new AppError("CONFLICT", "Conecta Meta Ads para continuar.");
  const options = await adsProvider().listAdAccounts(connection.externalAccountId);
  const current = await refreshAdAccount(db, brand.id, options);
  const accounts: AdAccountOption[] = options.map((option) => ({
    id: option.id,
    name: option.name,
    currency: option.currency,
    timezone: option.timezone,
    minimumDailyBudget: option.minimumDailyBudget,
    selectable: option.selectable,
    unusableReason: option.unusableReason,
  }));
  return { accounts, adAccount: current ? toAdAccountView(current) : null };
});
