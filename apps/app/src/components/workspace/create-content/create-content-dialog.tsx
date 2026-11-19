"use client";
import { ArrowLeft, Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import {
  ASPECT_RATIO_OPTIONS,
  CREATE_CONTENT_EVENT,
  createRequest,
  type AspectRatioOption,
  type ContentOption,
} from "@/lib/create-content";
import { useChat } from "../chat/chat-context";
import { useWorkspace } from "../context";
import { BriefStep } from "./brief-step";
import { FormatStep } from "./format-step";
import { OptionMenu } from "./option-menu";
import { ReferencePicker } from "./reference-picker";

type Step = "references" | "format" | "brief";

/** Pasos que recorre una opción, en orden. */
function stepsFor(option: ContentOption): Step[] {
  return [
    ...(option.references ? (["references"] as const) : []),
    ...(option.format ? (["format"] as const) : []),
    "brief",
  ];
}

/**
 * Asistente «Crear contenido»: elige tipo, referencias, formato y brief, y
 * envía el pedido armado al chat del agente. Se abre con el evento
 * `chizpa:create-content` en `window`.
 */
export function CreateContentDialog() {
  const t = useTranslations("createContent");
  const tCommon = useTranslations("common");
  const { brand } = useWorkspace();
  const { send } = useChat();
  const [open, setOpen] = useState(false);
  const [option, setOption] = useState<ContentOption | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [references, setReferences] = useState<string[]>([]);
  const [ratio, setRatio] = useState<AspectRatioOption>(
    ASPECT_RATIO_OPTIONS[0],
  );
  const [count, setCount] = useState(1);
  const [brief, setBrief] = useState("");

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(CREATE_CONTENT_EVENT, show);
    return () => window.removeEventListener(CREATE_CONTENT_EVENT, show);
  }, []);

  /** Vuelve al menú y limpia las elecciones. */
  function reset() {
    setOption(null);
    setStepIndex(0);
    setReferences([]);
    setRatio(ASPECT_RATIO_OPTIONS[0]);
    setCount(1);
    setBrief("");
  }

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (!next) reset();
  }

  const steps = option ? stepsFor(option) : [];
  const step = steps[stepIndex];
  const canContinue =
    step === "references"
      ? references.length >= (option?.references?.min ?? 0)
      : step === "brief"
        ? brief.trim().length > 0
        : true;

  function back() {
    if (stepIndex === 0) return reset();
    setStepIndex(stepIndex - 1);
  }

  function next() {
    if (!option || !canContinue) return;
    if (stepIndex < steps.length - 1) return setStepIndex(stepIndex + 1);
    const { key, values } = createRequest({
      option,
      references,
      ratio,
      count,
      brief,
    });
    send(t(`request.${key}`, values));
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={option ? t(`options.${option.id}.title`) : t("title")}
        closeLabel={tCommon("close")}
        className="w-[min(94vw,46rem)]"
      >
        {!option && <OptionMenu onPick={setOption} />}
        {option && (
          <div className="mt-2 flex flex-col gap-5">
            <p className="text-sm text-muted-foreground">
              {t("stepOf", { current: stepIndex + 1, total: steps.length })} ·{" "}
              {t(`steps.${step}`)}
            </p>
            {step === "references" && (
              <ReferencePicker
                brandId={brand.id}
                selected={references}
                onChange={setReferences}
              />
            )}
            {step === "format" && (
              <FormatStep
                ratio={ratio}
                count={count}
                onRatio={setRatio}
                onCount={setCount}
              />
            )}
            {step === "brief" && (
              <BriefStep
                brandId={brand.id}
                kind={option.kind}
                brief={brief}
                onBrief={setBrief}
              />
            )}
            <div className="flex items-center justify-between gap-2 border-t border-border pt-4">
              <Button variant="ghost" size="sm" onClick={back}>
                <ArrowLeft size={14} aria-hidden />
                {tCommon("back")}
              </Button>
              <Button
                variant={step === "brief" ? "gradient" : "primary"}
                onClick={next}
                disabled={!canContinue}
              >
                {step === "brief" && <Sparkles size={14} aria-hidden />}
                {step === "brief" ? t("submit") : tCommon("continue")}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
