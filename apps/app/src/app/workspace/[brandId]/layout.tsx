import { notFound, redirect } from "next/navigation";
import { AppError } from "@chizpa/shared";
import { WorkspaceShell } from "@/components/workspace/shell";
import { getUiState, listTeams, mergeUiState } from "@/lib/account";
import { requireBrandAccess } from "@/lib/access";
import { shouldRedirectToNoSubscription } from "@/lib/billing/access-state";
import { teamAccessState } from "@/lib/billing/queries";
import { listBrands } from "@/lib/brands";
import { teamCredits } from "@/lib/credits";
import { requirePageSession } from "@/lib/session";
import { isStaffSession } from "@/lib/staff";

/**
 * Carga la marca (validando acceso), las marcas del equipo y el saldo, y
 * recuerda la marca como la última usada.
 */
export default async function WorkspaceLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ brandId: string }>;
}) {
  const { brandId } = await params;
  const session = await requirePageSession();
  const access = await requireBrandAccess(session.user.id, brandId).catch((error: unknown) => {
    if (error instanceof AppError && error.code === "NOT_FOUND") notFound();
    throw error;
  });
  const { brand, role } = access;
  const teamAccess = await teamAccessState(brand.teamId);
  const actor = { isStaff: isStaffSession(session), impersonating: Boolean(session.session.impersonatedBy) };
  if (shouldRedirectToNoSubscription(teamAccess, actor)) redirect(`/no-subscription?team=${brand.teamId}`);
  const [brands, credits, uiState, teams] = await Promise.all([
    listBrands(brand.teamId),
    teamCredits(brand.teamId),
    getUiState(session.user.id),
    listTeams(session.user.id),
  ]);
  if (uiState.lastBrandId !== brand.id) await mergeUiState(session.user.id, { lastBrandId: brand.id });

  return (
    <WorkspaceShell
      brand={{ id: brand.id, name: brand.name, iconColor: brand.iconColor, timezone: brand.timezone }}
      brands={brands.map(({ id, name, iconColor, websiteUrl }) => ({ id, name, iconColor, websiteUrl }))}
      credits={credits}
      user={{
        id: session.user.id,
        name: session.user.name,
        email: session.user.email,
        locale: session.user.locale ?? "es",
        timezone: session.user.timezone ?? "America/Santiago",
        isStaff: isStaffSession(session),      }}
      team={{ id: brand.teamId, role, teams }}
      layout={{ chatHidden: uiState.chatHidden === true, workspaceHidden: uiState.workspaceHidden === true }}
    >
      {children}
    </WorkspaceShell>
  );
}
