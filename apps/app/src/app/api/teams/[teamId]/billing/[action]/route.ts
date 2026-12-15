import { getTranslations } from "next-intl/server";
import { AppError } from "@chizpa/shared";
import { requireTeamRole } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { actionDeps } from "@/lib/billing/action-deps";
import {
  createPortalSession,
  createSubscriptionCheckout,
  createTopupCheckout,
  subscriptionCheckoutSchema,
  topupCheckoutSchema,
} from "@/lib/billing/checkout";
import { parseBillingAction, rolesFor } from "@/lib/billing/permissions";
import { planTargetSchema, retryPaymentSchema } from "@/lib/billing/schemas";
import {
  cancelAtPeriodEnd,
  cancelPendingChange,
  changePlan,
  pause,
  previewPlanChange,
  reactivate,
  resume,
  retryPayment,
} from "@/lib/billing/subscription-actions";
import { trackEvent } from "@/lib/observability";

/**
 * Acciones de cobro; cada una exige los roles de `lib/billing/permissions`:
 * - `checkout`, `topup`, `portal`: devuelven `{ url }` para redirigir a Stripe.
 * - `preview-plan-change`: estimación del cobro de un cambio de plan.
 * - `change-plan`: upgrade inmediato con prorrateo o downgrade al fin del periodo.
 * - `cancel-pending-change`: descarta el downgrade agendado.
 * - `cancel` / `reactivate`: cancelación al fin del periodo y su reversa.
 * - `pause` / `resume`: pausa del cobro (con tope de días) y su reversa.
 * - `retry-payment`: reintenta una factura abierta.
 */
export const POST = authed<{ teamId: string; action: string }>(async ({ req, params, session }) => {
  const action = parseBillingAction(params.action);
  if (!action || action === "view-invoices") throw new AppError("NOT_FOUND", "Acción desconocida.");
  await requireTeamRole(session.user.id, params.teamId, rolesFor(action));
  const { email } = session.user;
  switch (action) {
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
    case "preview-plan-change":
      return previewPlanChange(actionDeps(), params.teamId, await parseBody(req, planTargetSchema));
    case "change-plan":
      return changePlan(actionDeps(), params.teamId, await parseBody(req, planTargetSchema));
    case "cancel-pending-change":
      return cancelPendingChange(actionDeps(), params.teamId);
    case "cancel":
      return cancelAtPeriodEnd(actionDeps(), params.teamId);
    case "reactivate":
      return reactivate(actionDeps(), params.teamId);
    case "pause":
      return pause(actionDeps(), params.teamId);
    case "resume":
      return resume(actionDeps(), params.teamId);
    case "retry-payment":
      return retryPayment(actionDeps(), params.teamId, (await parseBody(req, retryPaymentSchema)).invoiceId);
  }
});
