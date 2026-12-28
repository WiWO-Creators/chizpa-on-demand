import { listSocialAccounts } from "@chizpa/publishing";
import { requireBrandAccess } from "@/lib/access";
import { authed } from "@/lib/api";
import { db } from "@/lib/db";
import { toAccountView } from "@/lib/social";

type Params = { brandId: string };

/** Cuentas conectadas de la marca. */
export const GET = authed<Params>(async ({ params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  return {
    accounts: (await listSocialAccounts(db, brand.id)).map(toAccountView),
  };
});
