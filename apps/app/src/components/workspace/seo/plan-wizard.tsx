"use client";
import { SEO_PLAN_WEEKS } from "@chizpa/shared";
import { Check, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { cn } from "@/lib/cn";
import { useWorkspace } from "../context";
import { useErrorMessage } from "../settings/use-error-message";
import { FrequencyPicker } from "./frequency-picker";
import { useCreatePlan } from "./use-seo";

/** Ritmo propuesto la primera vez. */
const DEFAULT_POSTS_PER_WEEK = 3;
/** Pasos que se muestran mientras el agente arma el plan. */
const BUILD_STEPS = [
  "readingDna",
  "findingKeywords",
  "spacingArticles",
] as const;
/** Cada cuánto avanza el paso visible mientras se espera la respuesta. */
const STEP_INTERVAL_MS = 2_500;

/**
 * Lista de pasos de armado; el actual gira y los anteriores quedan marcados.
 * @param props Índice del paso en curso.
 */
function BuildSteps({ current }: { current: number }) {
  const t = useTranslations("seo.wizard");
  return (
    <ol aria-live="polite" className="mt-6 flex flex-col gap-3">
      {BUILD_STEPS.map((step, index) => (
        <li
          key={step}
          className={cn(
            "flex items-center gap-3 text-sm transition-opacity",
            index > current && "opacity-40",
          )}
        >
          {index < current ? (
            <Check size={16} aria-hidden className="text-success" />
          ) : index === current ? (
            <Loader2
              size={16}
              aria-hidden
              className="animate-spin text-primary"
            />
          ) : (
            <span
              aria-hidden
              className="size-4 rounded-full border border-border"
            />
          )}
          {t(step)}
        </li>
      ))}
    </ol>
  );
}

/**
 * Asistente del calendario de blog: elegir cuántos artículos por semana y
 * crear con IA las ideas de las próximas dos semanas.
 * @param props Apertura, ritmo actual (si existe) y cambio de apertura.
 */
export function PlanWizard({
  open,
  postsPerWeek,
  onOpenChange,
}: {
  open: boolean;
  postsPerWeek: number | null;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("seo.wizard");
  const { brand } = useWorkspace();
  const errorMessage = useErrorMessage();
  const plan = useCreatePlan(brand.id);
  const [selected, setSelected] = useState(
    postsPerWeek ?? DEFAULT_POSTS_PER_WEEK,
  );
  const [step, setStep] = useState(0);
  const building = plan.isPending;

  useEffect(() => {
    if (!building) return;
    const timer = setInterval(
      () => setStep((current) => Math.min(current + 1, BUILD_STEPS.length - 1)),
      STEP_INTERVAL_MS,
    );
    return () => clearInterval(timer);
  }, [building]);

  function create() {
    setStep(0);
    plan.mutate(
      { postsPerWeek: selected },
      {
        onSuccess: () => {
          onOpenChange(false);
          toast.success(t("monthPlanned"));
        },
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !building && onOpenChange(next)}
    >
      <DialogContent
        title={t("title")}
        closeLabel={t("close")}
        className="w-[min(92vw,30rem)]"
      >
        {building ? (
          <>
            <p className="mt-2 text-sm text-muted-foreground">
              {t("buildingSubtitle")}
            </p>
            <BuildSteps current={step} />
          </>
        ) : (
          <>
            <p className="mt-2 text-sm text-muted-foreground">
              {t("stepSubtitle")}
            </p>
            <div className="mt-6">
              <FrequencyPicker
                legend={t("frequencyLabel")}
                value={selected}
                onChange={setSelected}
                hint={t("ideasCount", { count: selected * SEO_PLAN_WEEKS })}
              />
            </div>
            <Button variant="gradient" className="mt-6 w-full" onClick={create}>
              {t("createIdeas")}
            </Button>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
