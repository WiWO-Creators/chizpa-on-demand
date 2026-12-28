import { createPostsFromLibrary, listPostsInRange } from "@chizpa/publishing";
import { calendarRangeSchema, publishFromLibrarySchema } from "@chizpa/shared";
import { requireBrandAccess } from "@/lib/access";
import { authed, parseBody, parseWith } from "@/lib/api";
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

/** Publicar desde la Library: deja un post en revisión por red elegida. */
export const POST = authed<Params>(async ({ req, params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  const input = await parseBody(req, publishFromLibrarySchema);
  const posts = await createPostsFromLibrary(db, brand.id, input);
  return Response.json(
    { postIds: posts.map((post) => post.id) },
    { status: 201 },
  );
});
