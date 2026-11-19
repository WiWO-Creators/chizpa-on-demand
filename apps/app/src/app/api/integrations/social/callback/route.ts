import { upsertSocialAccount } from "@chizpa/publishing";
import { AppError } from "@chizpa/shared";
import { NextResponse, type NextRequest } from "next/server";
import { requireBrandAccess } from "@/lib/access";
import { env } from "@/lib/env";
import { db } from "@/lib/db";
import { getSession } from "@/lib/session";
import { socialProvider, verifyConnectState } from "@/lib/social";

/**
 * Vuelve a Integraciones con el resultado en la query.
 * @param brandId Marca, o `null` si no se pudo leer el state.
 * @param result `connected=<red>` o `error=<código>`.
 */
function backToIntegrations(
  brandId: string | null,
  result: Record<string, string>,
): NextResponse {
  const url = new URL(
    brandId ? `/workspace/${brandId}/integrations` : "/brands",
    env().APP_URL,
  );
  for (const [key, value] of Object.entries(result))
    url.searchParams.set(key, value);
  return NextResponse.redirect(url);
}

/**
 * Callback del OAuth social (Zernio vuelve aquí con `accountId`). Verifica el
 * state firmado, el acceso del usuario y que la cuenta sea del perfil de la marca.
 */
export async function GET(req: NextRequest) {
  const query = req.nextUrl.searchParams;
  let brandId: string | null = null;
  try {
    const state = verifyConnectState(query.get("state"));
    brandId = state.brandId;
    const session = await getSession();
    if (!session || session.user.id !== state.userId)
      throw new AppError("FORBIDDEN", "Sesión distinta.");
    if (query.get("error"))
      return backToIntegrations(brandId, { error: "denied" });
    const { brand } = await requireBrandAccess(session.user.id, state.brandId);
    const accountId = query.get("accountId");
    const account =
      brand.zernioProfileId && accountId
        ? await socialProvider().getAccount(brand.zernioProfileId, accountId)
        : null;
    if (!account || account.platform !== state.platform)
      throw new AppError("FORBIDDEN", "La cuenta no corresponde a esta marca.");
    await upsertSocialAccount(db, brand.id, account);
    return backToIntegrations(brand.id, { connected: account.platform });
  } catch (error) {
    if (!(error instanceof AppError)) console.error(error);
    return backToIntegrations(brandId, { error: "failed" });
  }
}
