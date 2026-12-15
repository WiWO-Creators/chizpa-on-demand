import { redirect } from "next/navigation";
import { teamAccessState } from "@/lib/billing/queries";
import { billingTeam } from "@/lib/billing/team";
import { requirePageSession } from "@/lib/session";

/**
 * Punto de entrada que decide a dónde va el equipo según su acceso: con
 * acceso completo al inicio y, con plan cancelado, en pausa, vencido o
 * inexistente, a `/no-subscription`. Sirve de destino único para enlaces y
 * regresos externos que no conocen el estado del plan.
 */
export default async function CheckSubscriptionPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requirePageSession();
  const { teamId } = await billingTeam(session, (await searchParams).team);
  const access = await teamAccessState(teamId);
  redirect(access.level === "full" ? "/" : `/no-subscription?team=${teamId}`);
}
