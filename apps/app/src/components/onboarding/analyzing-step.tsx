"use client";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  Loader2,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  brandDnaKey,
  useBrandDna,
  type BrandDnaView,
} from "@/components/brand-dna/use-brand-dna";
import { Button } from "@/components/ui/button";
import { useErrorMessage } from "@/components/workspace/settings/use-error-message";
import { researchErrorKey } from "@/lib/onboarding";
import { StepShell } from "./step-shell";
import { startResearch, useOnboardingNav } from "./use-onboarding";

/** Lo que el análisis extrae, en el orden en que se muestra. */
const EXTRACTS = ["identity", "visual", "voice", "products"] as const;

/**
 * Espera del research: consulta el estado y pasa a la revisión al terminar.
 * Si falla, ofrece reintentar o completar el Brand DNA a mano.
 * @param props Vista inicial del Brand DNA.
 */
export function AnalyzingStep({ view: initial }: { view: BrandDnaView }) {
  const t = useTranslations("onboarding.analyzing");
  const errorMessage = useErrorMessage();
  const queryClient = useQueryClient();
  const { advance } = useOnboardingNav();
  const brandId = initial.brand.id;
  const { data: view = initial } = useBrandDna(brandId, initial);
  const status = view.brand.researchStatus;
  const [pending, setPending] = useState(false);
  const advanced = useRef(false);

  useEffect(() => {
    if (status !== "done" || advanced.current) return;
    advanced.current = true;
    advance(brandId, "brand-dna-review").catch((error: unknown) => {
      advanced.current = false;
      toast.error(errorMessage(error));
    });
  }, [status, brandId, advance, errorMessage]);

  async function retry() {
    setPending(true);
    try {
      await startResearch(brandId);
      await queryClient.invalidateQueries({ queryKey: brandDnaKey(brandId) });
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setPending(false);
    }
  }

  if (status === "failed" || status === "idle") {
    return (
      <StepShell
        title={t("failedTitle")}
        description={t(`errors.${researchErrorKey(view.brand.researchError)}`)}
        visual={
          <AlertTriangle
            size={36}
            aria-hidden
            className="mb-2 text-destructive"
          />
        }
      >
        <div className="flex flex-wrap justify-center gap-3">
          <Button
            variant="ghost"
            className="bg-white"
            onClick={() =>
              advance(brandId, "brand-dna-review").catch((error: unknown) =>
                toast.error(errorMessage(error)),
              )
            }
          >
            {t("manual")}
          </Button>
          <Button
            variant="gradient"
            onClick={retry}
            disabled={pending}
            aria-busy={pending}
          >
            {pending ? (
              <Loader2 size={16} aria-hidden className="animate-spin" />
            ) : (
              <RotateCcw size={16} aria-hidden />
            )}
            {t("retry")}
          </Button>
        </div>
      </StepShell>
    );
  }

  return (
    <StepShell
      title={t("title")}
      description={t("description", {
        url: view.brand.websiteUrl?.replace(/^https?:\/\//, "") ?? "",
      })}
      visual={
        <span
          className="relative mb-3 flex size-16 items-center justify-center"
          aria-hidden
        >
          <span className="absolute inset-0 animate-ping rounded-full opacity-30 [background:var(--credits-gradient)] motion-reduce:animate-none" />
          <span className="relative flex size-14 items-center justify-center rounded-full text-white [background:var(--credits-gradient)]">
            <Sparkles size={24} />
          </span>
        </span>
      }
    >
      <ul
        role="status"
        aria-live="polite"
        aria-label={t("title")}
        className="mx-auto flex w-full max-w-xs flex-col gap-2 rounded-card bg-white p-4 shadow-sm"
      >
        {EXTRACTS.map((key) => (
          <li key={key} className="flex items-center gap-3 text-sm">
            <Loader2
              size={16}
              aria-hidden
              className="shrink-0 animate-spin text-primary motion-reduce:animate-none"
            />
            {t(`extracts.${key}`)}
          </li>
        ))}
      </ul>
      <p className="text-center text-xs text-muted-foreground">{t("hint")}</p>
      <div className="flex justify-center">
        <Button
          variant="ghost"
          size="sm"
          onClick={() =>
            advance(brandId, "brand-dna-review").catch((error: unknown) =>
              toast.error(errorMessage(error)),
            )
          }
        >
          {t("skipWait")}
          <ArrowRight size={14} aria-hidden />
        </Button>
      </div>
    </StepShell>
  );
}
