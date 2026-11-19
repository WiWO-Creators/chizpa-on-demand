import { notFound, redirect } from "next/navigation";
import {
  AppError,
  ONBOARDING_DONE,
  ONBOARDING_STEPS,
  type OnboardingStep,
} from "@chizpa/shared";
import { AnalyzingStep } from "@/components/onboarding/analyzing-step";
import { InviteStep } from "@/components/onboarding/invite-step";
import { ManualProfileStep } from "@/components/onboarding/manual-profile-step";
import { OnboardingHeader } from "@/components/onboarding/onboarding-header";
import { PillarsStep } from "@/components/onboarding/pillars-step";
import { ReviewStep } from "@/components/onboarding/review-step";
import { WebsiteUrlStep } from "@/components/onboarding/website-url-step";
import { MANAGER_ROLES, requireBrandAccess } from "@/lib/access";
import { brandDnaView } from "@/lib/brand-dna";
import { NEW_BRAND, ONBOARDING_EXIT_VIEW } from "@/lib/onboarding";
import { requirePageSession } from "@/lib/session";

/** Pasos posibles antes de que la marca exista. */
const NEW_BRAND_STEPS: readonly OnboardingStep[] = [
  "website-url",
  "manual-brand-profile",
];

const isStep = (value: string): value is OnboardingStep =>
  (ONBOARDING_STEPS as readonly string[]).includes(value);

/**
 * Paso del onboarding de una marca. `new` cubre los pasos previos a crearla;
 * una marca con el onboarding cerrado va directo al workspace.
 */
export default async function OnboardingStepPage({
  params,
}: {
  params: Promise<{ brandId: string; step: string }>;
}) {
  const { brandId, step } = await params;
  if (!isStep(step)) notFound();
  const session = await requirePageSession();

  if (brandId === NEW_BRAND) {
    if (!NEW_BRAND_STEPS.includes(step)) notFound();
    return (
      <>
        <OnboardingHeader step={step} brandId={NEW_BRAND} hasWebsite={false} />
        {step === "website-url" ? (
          <WebsiteUrlStep brandId={NEW_BRAND} initialUrl={null} />
        ) : (
          <ManualProfileStep brandId={NEW_BRAND} initial={null} />
        )}
      </>
    );
  }

  const { brand, role } = await requireBrandAccess(
    session.user.id,
    brandId,
  ).catch((error: unknown) => {
    if (error instanceof AppError && error.code === "NOT_FOUND") notFound();
    throw error;
  });
  if (brand.onboardingStep === ONBOARDING_DONE)
    redirect(`/workspace/${brand.id}/${ONBOARDING_EXIT_VIEW}`);
  const view = await brandDnaView(brand.id);

  return (
    <>
      <OnboardingHeader
        step={step}
        brandId={brand.id}
        hasWebsite={Boolean(brand.websiteUrl)}
      />
      <StepBody
        step={step}
        view={view}
        teamId={brand.teamId}
        canInvite={MANAGER_ROLES.includes(role)}
      />
    </>
  );
}

/**
 * Componente del paso para una marca existente.
 * @param props Paso, Brand DNA, equipo y permiso de invitar.
 */
function StepBody({
  step,
  view,
  teamId,
  canInvite,
}: {
  step: OnboardingStep;
  view: Awaited<ReturnType<typeof brandDnaView>>;
  teamId: string;
  canInvite: boolean;
}) {
  const brandId = view.brand.id;
  switch (step) {
    case "website-url":
      return (
        <WebsiteUrlStep
          key={brandId}
          brandId={brandId}
          initialUrl={view.brand.websiteUrl}
        />
      );
    case "manual-brand-profile":
      return <ManualProfileStep brandId={brandId} initial={view.brand} />;
    case "select-pillars":
      return <PillarsStep view={view} />;
    case "analyzing":
      return <AnalyzingStep view={view} />;
    case "brand-dna-review":
      return <ReviewStep view={view} />;
    case "invite-team":
      return (
        <InviteStep brandId={brandId} teamId={teamId} canInvite={canInvite} />
      );
  }
}
