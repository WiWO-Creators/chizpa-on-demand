"use client";
import { ArrowLeft, ArrowRight, Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { cn } from "@/lib/cn";
import {
  briefLimit,
  CREATE_CONTENT_EVENT,
  createRequest,
  initialState,
  stepComplete,
  type ContentOption,
  type WizardState,
  type WizardStep,
} from "@/lib/create-content";
import { useChat } from "../chat/chat-context";
import { useWorkspace } from "../context";
import { ActorStep } from "./actor-step";
import { AssetPicker } from "./asset-picker";
import { BriefStep } from "./brief-step";
import { FormatStep } from "./format-step";
import { LanguageStep } from "./language-step";
import { OptionMenu } from "./option-menu";
import { UrlStep } from "./url-step";

/**
 * Asistente «Crear contenido»: elige un método del catálogo, recorre sus pasos
 * y envía el pedido armado al chat del agente. Se abre con el evento
 * `chizpa:create-content` en `window`.
 */
export function CreateContentDialog() {
  const t = useTranslations("createContent");
  const tCommon = useTranslations("common");
  const { send } = useChat();
  const [open, setOpen] = useState(false);
  const [option, setOption] = useState<ContentOption | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [state, setState] = useState<WizardState>(() => initialState(null));

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(CREATE_CONTENT_EVENT, show);
    return () => window.removeEventListener(CREATE_CONTENT_EVENT, show);
  }, []);

  /** Elige un método (o vuelve al menú con `null`) y limpia las elecciones. */
  function choose(next: ContentOption | null) {
    setOption(next);
    setStepIndex(0);
    setState(initialState(next));
  }

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (!next) choose(null);
  }

  const steps = option?.steps ?? [];
  const step = steps[stepIndex];
  const last = stepIndex === steps.length - 1;
  const canContinue =
    option !== null && step !== undefined && stepComplete(option, step, state);

  function back() {
    if (stepIndex === 0) return choose(null);
    setStepIndex(stepIndex - 1);
  }

  function next() {
    if (!option || !canContinue) return;
    if (!last) return setStepIndex(stepIndex + 1);
    const { key, values } = createRequest(option, state);
    send(t(`request.${key}`, values));
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={option ? t(`options.${option.id}.title`) : t("title")}
        closeLabel={tCommon("close")}
        className="w-[min(94vw,52rem)]"
      >
        {!option && <OptionMenu onPick={choose} />}
        {option && step && (
          <div className="mt-2 flex flex-col gap-5">
            <StepProgress steps={steps} current={stepIndex} />
            <StepBody
              option={option}
              step={step}
              state={state}
              onChange={(patch) => setState({ ...state, ...patch })}
            />
            <div className="flex items-center justify-between gap-2 border-t border-border pt-4">
              <Button variant="ghost" size="sm" onClick={back}>
                <ArrowLeft size={14} aria-hidden />
                {tCommon("back")}
              </Button>
              <Button
                variant={last ? "gradient" : "primary"}
                onClick={next}
                disabled={!canContinue}
              >
                {last && <Sparkles size={14} aria-hidden />}
                {last ? t("submit") : tCommon("continue")}
                {!last && <ArrowRight size={14} aria-hidden />}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Barras de progreso y nombre del paso actual.
 * @param props Pasos del método e índice actual.
 */
function StepProgress({
  steps,
  current,
}: {
  steps: readonly WizardStep[];
  current: number;
}) {
  const t = useTranslations("createContent");
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted-foreground">
        {t("stepOf", { current: current + 1, total: steps.length })} ·{" "}
        <span className="font-medium text-foreground">
          {t(`steps.${steps[current]}`)}
        </span>
      </p>
      <div className="flex gap-1" aria-hidden>
        {steps.map((id, index) => (
          <span
            key={id}
            className={cn(
              "h-1 flex-1 rounded-pill bg-muted transition-colors",
              index <= current && "bg-primary",
            )}
          />
        ))}
      </div>
    </div>
  );
}

interface StepBodyProps {
  option: ContentOption;
  step: WizardStep;
  state: WizardState;
  onChange: (patch: Partial<WizardState>) => void;
}

/**
 * Contenido del paso actual.
 * @param props Método, paso, elecciones y receptor de cambios.
 */
function StepBody({ option, step, state, onChange }: StepBodyProps) {
  const { brand } = useWorkspace();
  switch (step) {
    case "references":
      return (
        <AssetPicker
          brandId={brand.id}
          type="image"
          max={option.references?.max ?? 1}
          selected={state.references}
          onChange={(references) => onChange({ references })}
          products
        />
      );
    case "source":
      return (
        <AssetPicker
          brandId={brand.id}
          type={option.source ?? option.kind}
          max={1}
          selected={state.source ? [state.source] : []}
          onChange={([source]) => onChange({ source: source ?? null })}
        />
      );
    case "url":
      return <UrlStep url={state.url} onUrl={(url) => onChange({ url })} />;
    case "actor":
      return (
        <ActorStep
          actorId={state.actorId}
          onActor={(actorId) => onChange({ actorId })}
        />
      );
    case "language":
      return (
        <LanguageStep
          language={state.language}
          onLanguage={(language) => onChange({ language })}
          spoken={option.request === "addCaptions"}
        />
      );
    case "format":
    case "videoFormat":
      return (
        <FormatBody
          option={option}
          step={step}
          state={state}
          onChange={onChange}
        />
      );
    case "brief":
      return (
        <BriefStep
          brandId={brand.id}
          kind={option.kind}
          brief={state.brief}
          onBrief={(brief) => onChange({ brief })}
          maxChars={briefLimit(option)}
          optional={option.briefOptional}
          script={option.request === "ugc"}
        />
      );
  }
}

/**
 * Paso de formato de imagen (cantidad o slides) o de video (duración).
 * @param props Método, paso, elecciones y receptor de cambios.
 */
function FormatBody({ option, step, state, onChange }: StepBodyProps) {
  const video = step === "videoFormat";
  const amountLabel = video
    ? "duration"
    : option.request === "carousel"
      ? "slides"
      : "count";
  return (
    <FormatStep
      ratios={option.ratios ?? []}
      ratio={state.ratio}
      onRatio={(ratio) => onChange({ ratio })}
      amountLabel={amountLabel}
      amounts={(video ? option.durations : option.counts) ?? []}
      amount={video ? state.duration : state.count}
      onAmount={(amount) =>
        onChange(video ? { duration: amount } : { count: amount })
      }
    />
  );
}
