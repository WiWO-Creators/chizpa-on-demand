import { requireTeamRole } from "@/lib/access";
import { authed } from "@/lib/api";
import { teamPlan, teamQuotas } from "@/lib/quotas";

/** Uso frente a límites del plan: marcas, miembros y trabajos en paralelo. */
export const GET = authed<{ teamId: string }>(async ({ params, session }) => {
  await requireTeamRole(session.user.id, params.teamId);
  const [quotas, plan] = await Promise.all([teamQuotas(params.teamId), teamPlan(params.teamId)]);
  return { ...quotas, parallelJobs: { limit: plan.maxParallelJobs, planName: plan.name } };
});
