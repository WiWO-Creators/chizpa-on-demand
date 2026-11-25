import { getTranslations } from "next-intl/server";
import { AppError } from "@chizpa/shared";
import { requireTeamRole } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import {
  createPortalSession,
  createSubscriptionCheckout,
  createTopupCheckout,
  subscriptionCheckoutSchema,
  topupCheckoutSchema,
} from "@/lib/billing/checkout";
import { trackEvent } from "@/lib/observability";

/**
 * Acciones de cobro (solo el dueño del equipo):
 * - `checkout`: suscribirse a un plan.
 * - `topup`: comprar créditos.
 * - `portal`: abrir el Customer Portal.
 * Devuelve `{ url }` para redirigir.
 */
export const POST = authed<{ teamId: string; action: string }>(async ({ req, params, session }) => {
  await requireTeamRole(session.user.id, params.teamId, ["owner"]);
  const { email } = session.user;
  switch (params.action) {
    case "checkout": {
      const input = await parseBody(req, subscriptionCheckoutSchema);
      const url = await createSubscriptionCheckout(params.teamId, email, input, session.user.id);
      trackEvent("checkout_started", { userId: session.user.id, teamId: params.teamId }, { plan: input.plan, cadence: input.cadence });
      return { url };
    }
    case "topup": {
      const input = await parseBody(req, topupCheckoutSchema);
      const t = await getTranslations("billing");
      return { url: await createTopupCheckout(params.teamId, email, input, t("topupProductName")) };
    }
    case "portal":
      return { url: await createPortalSession(params.teamId, "/billing/credits") };
    default:
      throw new AppError("NOT_FOUND", "Acción desconocida.");
  }
});
