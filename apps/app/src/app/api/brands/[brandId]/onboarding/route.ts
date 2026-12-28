import { onboardingStepSchema } from "@chizpa/shared";
import { requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { setOnboardingStep } from "@/lib/brand-dna";
import { trackEvent } from "@/lib/observability";

type Params = { brandId: string };

/** Guarda el paso del onboarding (`done` lo cierra y registra el evento de producto). */
export const PUT = authed<Params>(async ({ req, params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  const { step } = await parseBody(req, onboardingStepSchema);
  await setOnboardingStep(params.brandId, step);
  if (step === "done" && brand.onboardingStep !== "done") {
    trackEvent("onboarding_completed", { userId: session.user.id, teamId: brand.teamId, brandId: brand.id });
  }
  return { step };
});
