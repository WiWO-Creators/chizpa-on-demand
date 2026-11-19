import { getSeoPlan } from "@chizpa/publishing";
import { requireBrandAccess } from "@/lib/access";
import { authed } from "@/lib/api";
import { db } from "@/lib/db";

type Params = { brandId: string };

/** Plan del calendario de blog, o `null` si la marca aún no lo configura. */
export const GET = authed<Params>(async ({ params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  const plan = await getSeoPlan(db, brand.id);
  return { plan: plan && { postsPerWeek: plan.postsPerWeek } };
});
