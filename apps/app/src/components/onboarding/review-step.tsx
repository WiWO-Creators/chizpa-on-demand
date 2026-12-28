"use client";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { IdentitySection } from "@/components/brand-dna/identity-section";
import { ProductsSection } from "@/components/brand-dna/products-section";
import { ScoreCard } from "@/components/brand-dna/score-card";
import type { SectionActionProps } from "@/components/brand-dna/section-action";
import { SectionCard } from "@/components/brand-dna/section-card";
import { TextSection } from "@/components/brand-dna/text-sections";
import {
  useBrandDna,
  type BrandDnaView,
} from "@/components/brand-dna/use-brand-dna";
import { VisualSection } from "@/components/brand-dna/visual-section";
import { useErrorMessage } from "@/components/workspace/settings/use-error-message";
import {
  REVIEW_SECTIONS,
  reviewScore,
  type ReviewSection,
} from "@/lib/onboarding";
import { StepShell } from "./step-shell";
import { useOnboardingNav } from "./use-onboarding";

/**
 * Contenido de una sección de la revisión.
 * @param props Sección, vista y acción de confirmar.
 */
function ReviewSectionBody({
  section,
  view,
  action,
}: {
  section: ReviewSection;
  view: BrandDnaView;
  action: SectionActionProps;
}) {
  if (section === "identity")
    return <IdentitySection view={view} action={action} />;
  if (section === "visual")
    return <VisualSection view={view} action={action} />;
  if (section === "voice")
    return <TextSection section="voice" view={view} action={action} />;
  return (
    <ProductsSection
      brandId={view.brand.id}
      action={{ ...action, disabled: view.productCount === 0 }}
    />
  );
}

/**
 * Revisión del Brand DNA extraído: secciones que se confirman en orden y
 * suben el score. La última confirmación pasa a invitar al equipo.
 * @param props Vista inicial del Brand DNA.
 */
export function ReviewStep({ view: initial }: { view: BrandDnaView }) {
  const t = useTranslations("onboarding.review");
  const tSections = useTranslations("brandDna.sections");
  const errorMessage = useErrorMessage();
  const { advance } = useOnboardingNav();
  const { data: view = initial } = useBrandDna(initial.brand.id, initial);
  const [confirmed, setConfirmed] = useState(0);
  const [open, setOpen] = useState<ReviewSection | null>(REVIEW_SECTIONS[0]);
  const next = REVIEW_SECTIONS[confirmed];
  const hint = next
    ? t("reach", {
        action: t(`confirm.${next}`),
        score: reviewScore(view.signals, confirmed + 1),
      })
    : t("ready");

  async function confirm(index: number) {
    const following = REVIEW_SECTIONS[index + 1];
    setConfirmed((current) => Math.max(current, index + 1));
    setOpen(following ?? null);
    if (following) return;
    try {
      await advance(view.brand.id, "invite-team");
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  return (
    <StepShell
      title={t("title")}
      description={t("description")}
      centered={false}
      width="md"
    >
      <p className="-mt-5 text-center text-sm text-muted-foreground">
        {t("hint")}
      </p>
      <div className="sticky top-2 z-10">
        <ScoreCard score={reviewScore(view.signals, confirmed)} hint={hint} />
      </div>
      {REVIEW_SECTIONS.map((section, index) => (
        <SectionCard
          key={section}
          title={tSections(section)}
          status={index < confirmed ? "completed" : undefined}
          open={open === section}
          onToggle={() =>
            setOpen((current) => (current === section ? null : section))
          }
        >
          <ReviewSectionBody
            key={view.brand.researchStatus}
            section={section}
            view={view}
            action={{
              label: t(`confirm.${section}`),
              kind: "next",
              onDone: () => confirm(index),
            }}
          />
        </SectionCard>
      ))}
      {view.productCount === 0 && open === "products" ? (
        <p className="text-center text-sm text-muted-foreground">
          {t("productsRequired")}
        </p>
      ) : null}
    </StepShell>
  );
}
