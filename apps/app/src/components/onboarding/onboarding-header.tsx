"use client";
import { ONBOARDING_DONE, type OnboardingStep } from "@chizpa/shared";
import { ChevronLeft, Loader2 } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useErrorMessage } from "@/components/workspace/settings/use-error-message";
import { ONBOARDING_PROGRESS, previousStep } from "@/lib/onboarding";
import { NEW_BRAND, stepHref, useOnboardingNav } from "./use-onboarding";

/**
 * Salida anticipada al workspace, con confirmación.
 * @param props Marca.
 */
function SkipOnboarding({ brandId }: { brandId: string }) {
  const t = useTranslations("onboarding.skip");
  const errorMessage = useErrorMessage();
  const { advance } = useOnboardingNav();
  const [pending, setPending] = useState(false);

  async function skip() {
    setPending(true);
    try {
      await advance(brandId, ONBOARDING_DONE);
    } catch (error) {
      toast.error(errorMessage(error));
      setPending(false);
    }
  }

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm">
          {t("trigger")}
        </Button>
      </DialogTrigger>
      <DialogContent
        title={t("title")}
        closeLabel={t("close")}
        className="w-[min(92vw,30rem)]"
      >
        <p className="mt-2 text-sm text-muted-foreground">{t("description")}</p>
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <DialogClose asChild>
            <Button variant="outline">{t("continue")}</Button>
          </DialogClose>
          <Button
            variant="dark"
            onClick={skip}
            disabled={pending}
            aria-busy={pending}
          >
            {pending ? (
              <Loader2 size={16} aria-hidden className="animate-spin" />
            ) : null}
            {t("confirm")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Cabecera del onboarding: volver, barra de avance y saltar.
 * @param props Paso actual, marca y si tiene web.
 */
export function OnboardingHeader({
  step,
  brandId,
  hasWebsite,
}: {
  step: OnboardingStep;
  brandId: string;
  hasWebsite: boolean;
}) {
  const t = useTranslations("onboarding");
  const back = previousStep(step, hasWebsite);
  const progress = Math.round(ONBOARDING_PROGRESS[step] * 100);

  return (
    <header className="mx-auto flex w-full max-w-2xl items-center gap-3 px-4 pt-6 sm:pt-9">
      <Link
        href={back ? stepHref(brandId, back) : "/brands"}
        aria-label={t("back")}
        className="flex size-8 shrink-0 items-center justify-center rounded-full text-ink transition-colors hover:bg-white/70"
      >
        <ChevronLeft size={18} aria-hidden />
      </Link>
      <div
        role="progressbar"
        aria-label={t("progress")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress}
        className="h-2 flex-1 overflow-hidden rounded-full bg-[linear-gradient(90deg,rgb(124_92_255/0.12),rgb(255_122_69/0.12))]"
      >
        <div
          className="h-full rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none [background:linear-gradient(90deg,#5b8cff,#b660f0,#ff4f8b,#ff8a3d)]"
          style={{ width: `${progress}%` }}
        />
      </div>
      {brandId === NEW_BRAND ? null : <SkipOnboarding brandId={brandId} />}
    </header>
  );
}
