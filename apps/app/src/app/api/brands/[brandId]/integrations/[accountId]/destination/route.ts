import { AppError, selectDestinationSchema } from "@chizpa/shared";
import { isUuid, requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import {
  chooseAccountDestination,
  listAccountDestinations,
} from "@/lib/social";

type Params = { brandId: string; accountId: string };

/**
 * Valida el acceso a la marca y el formato del id de cuenta.
 * @param userId Usuario.
 * @param params Marca y cuenta.
 * @throws AppError NOT_FOUND si el id no es un UUID.
 */
async function authorize(userId: string, params: Params): Promise<string> {
  const { brand } = await requireBrandAccess(userId, params.brandId);
  if (!isUuid(params.accountId))
    throw new AppError("NOT_FOUND", "Cuenta no encontrada.");
  return brand.id;
}

/** Páginas, organizaciones o tableros disponibles y el elegido. */
export const GET = authed<Params>(async ({ params, session }) => {
  const brandId = await authorize(session.user.id, params);
  return listAccountDestinations(brandId, params.accountId);
});

/** Elige dónde publica la cuenta; `destinationId: null` = perfil personal (LinkedIn). */
export const PUT = authed<Params>(async ({ req, params, session }) => {
  const brandId = await authorize(session.user.id, params);
  const { destinationId } = await parseBody(req, selectDestinationSchema);
  return {
    account: await chooseAccountDestination(
      brandId,
      params.accountId,
      destinationId,
    ),
  };
});
