import { getTranslations } from "next-intl/server";
import { AppError } from "@chizpa/shared";
import { MANAGER_ROLES, requireTeamRole } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import {
  createPortalSession,
  createSubscriptionCheckout,
  createTopupCheckout,
  subscriptionCheckoutSchema,
  topupCheckoutSchema,
} from "@/lib/billing/checkout";

/**
 * Acciones de cobro (solo dueños y admins):
 * - `checkout`: suscribirse a un plan.
 * - `topup`: comprar créditos.
 * - `portal`: abrir el Customer Portal.
 * Devuelve `{ url }` para redirigir.
 */
export const POST = authed<{ teamId: string; action: string }>(async ({ req, params, session }) => {
  await requireTeamRole(session.user.id, params.teamId, MANAGER_ROLES);
  const { email } = session.user;
  switch (params.action) {
    case "checkout":
      return { url: await createSubscriptionCheckout(params.teamId, email, await parseBody(req, subscriptionCheckoutSchema)) };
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
