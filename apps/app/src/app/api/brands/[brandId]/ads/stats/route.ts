import { adsStatsInRange, getAdAccount } from "@chizpa/publishing";
import type { AdsStatsView } from "@chizpa/shared";
import { requireBrandAccess } from "@/lib/access";
import { rangeFromQuery } from "@/lib/ads";
import { authed } from "@/lib/api";
import { db } from "@/lib/db";

type Params = { brandId: string };

/** Totales y gasto diario del rango `from`/`to`. */
export const GET = authed<Params>(async ({ req, params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  const range = rangeFromQuery(req.nextUrl.searchParams);
  const account = await getAdAccount(db, brand.id);
  if (!account) return null;
  const stats: AdsStatsView = { currency: account.currency, ...(await adsStatsInRange(db, account.id, range)) };
  return stats;
});
