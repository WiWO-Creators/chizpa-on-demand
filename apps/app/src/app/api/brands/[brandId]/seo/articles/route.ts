import { listArticlesInRange } from "@chizpa/publishing";
import { calendarRangeSchema } from "@chizpa/shared";
import { requireBrandAccess } from "@/lib/access";
import { authed, parseWith } from "@/lib/api";
import { db } from "@/lib/db";
import { toArticleView } from "@/lib/seo";

type Params = { brandId: string };

/** Artículos del calendario SEO en un rango (`?from&to` en ISO). */
export const GET = authed<Params>(async ({ req, params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  const range = parseWith(
    calendarRangeSchema,
    Object.fromEntries(req.nextUrl.searchParams),
  );
  const articles = await listArticlesInRange(
    db,
    brand.id,
    new Date(range.from),
    new Date(range.to),
  );
  return {
    brandTimeZone: brand.timezone,
    articles: await Promise.all(articles.map(toArticleView)),
  };
});
