import { getSocialAccount, removeSocialAccount } from "@chizpa/publishing";
import { AppError } from "@chizpa/shared";
import { isUuid, MANAGER_ROLES, requireBrandAccess } from "@/lib/access";
import { authed } from "@/lib/api";
import { db } from "@/lib/db";
import { socialProvider } from "@/lib/social";

type Params = { brandId: string; accountId: string };

/** Desconecta una cuenta en el proveedor y la quita de la marca. */
export const DELETE = authed<Params>(async ({ params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId, MANAGER_ROLES);
  if (!isUuid(params.accountId))
    throw new AppError("NOT_FOUND", "Cuenta no encontrada.");
  const account = await getSocialAccount(db, brand.id, params.accountId);
  if (account.externalAccountId)
    await socialProvider().disconnect(account.externalAccountId);
  await removeSocialAccount(db, account.id);
  return { ok: true };
});
