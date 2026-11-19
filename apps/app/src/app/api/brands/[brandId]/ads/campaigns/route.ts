import { getAdAccount, listCampaignsWithMetrics } from "@chizpa/publishing";
import { requireBrandAccess } from "@/lib/access";
import { rangeFromQuery, toCampaignView } from "@/lib/ads";
import { authed } from "@/lib/api";
import { db } from "@/lib/db";

type Params = { brandId: string };

/** Campañas de la cuenta con métricas del rango `from`/`to`. */
export const GET = authed<Params>(async ({ req, params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  const range = rangeFromQuery(req.nextUrl.searchParams);
  const account = await getAdAccount(db, brand.id);
  if (!account) return { campaigns: [], currency: null };
  const rows = await listCampaignsWithMetrics(db, account.id, range);
  return { campaigns: rows.map(toCampaignView), currency: account.currency };
});
