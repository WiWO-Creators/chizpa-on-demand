import { listPostsInRange } from "@chizpa/publishing";
import { calendarRangeSchema } from "@chizpa/shared";
import { requireBrandAccess } from "@/lib/access";
import { authed, parseWith } from "@/lib/api";
import { db } from "@/lib/db";
import { toPostView } from "@/lib/social";

type Params = { brandId: string };

/** Posts del calendario social en un rango (`?from&to` en ISO). */
export const GET = authed<Params>(async ({ req, params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  const range = parseWith(
    calendarRangeSchema,
    Object.fromEntries(req.nextUrl.searchParams),
  );
  const posts = await listPostsInRange(
    db,
    brand.id,
    new Date(range.from),
    new Date(range.to),
  );
  return {
    brandTimeZone: brand.timezone,
    posts: await Promise.all(posts.map(toPostView)),
  };
});
