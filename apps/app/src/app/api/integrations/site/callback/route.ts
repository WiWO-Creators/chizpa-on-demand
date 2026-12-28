import { AppError } from "@chizpa/shared";
import { NextResponse, type NextRequest } from "next/server";
import { MANAGER_ROLES, requireBrandAccess } from "@/lib/access";
import { env } from "@/lib/env";
import { getSession } from "@/lib/session";
import { completeSiteOAuth, verifySiteState } from "@/lib/site-oauth";

/**
 * Vuelve a Integraciones con el resultado en la query.
 * @param brandId Marca, o `null` si no se pudo leer el state.
 * @param result `connected=<plataforma>` o `error=<código>`.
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
 * Callback del OAuth de WordPress.com y Shopify. Verifica el state firmado,
 * la firma de Shopify y el acceso del usuario antes de guardar la conexión.
 */
export async function GET(req: NextRequest) {
  const query = req.nextUrl.searchParams;
  let brandId: string | null = null;
  try {
    const state = verifySiteState(query.get("state"));
    brandId = state.brandId;
    const session = await getSession();
    if (!session || session.user.id !== state.userId)
      throw new AppError("FORBIDDEN", "Sesión distinta.");
    if (query.get("error"))
      return backToIntegrations(brandId, { error: "denied" });
    await requireBrandAccess(session.user.id, state.brandId, MANAGER_ROLES);
    const result = await completeSiteOAuth(state, query);
    return backToIntegrations(result.brandId, {
      connected: result.platform,
      ...(result.needsBlog ? { selectBlog: "1" } : {}),
    });
  } catch (error) {
    if (!(error instanceof AppError)) console.error(error);
    return backToIntegrations(brandId, { error: "failed" });
  }
}
