import { onboardingStepSchema } from "@chizpa/shared";
import { requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { setOnboardingStep } from "@/lib/brand-dna";

type Params = { brandId: string };

/** Guarda el paso del onboarding (`done` lo cierra). */
export const PUT = authed<Params>(async ({ req, params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId);
  const { step } = await parseBody(req, onboardingStepSchema);
  await setOnboardingStep(params.brandId, step);
  return { step };
});
