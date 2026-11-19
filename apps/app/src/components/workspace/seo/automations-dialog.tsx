"use client";
import type { SeoAutomationsInput } from "@chizpa/shared";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { cn } from "@/lib/cn";
import { useWorkspace } from "../context";
import { useErrorMessage } from "../settings/use-error-message";
import { FrequencyPicker } from "./frequency-picker";
import {
  useSaveSeoAutomations,
  useSeoAutomations,
  useSeoConnection,
} from "./use-seo";

type Toggle = "autoIdeas" | "autoWrite" | "autoApprove";

/** Interruptor con etiqueta, descripción y nota opcional (por qué está bloqueado). */
function AutomationSwitch({
  label,
  description,
  checked,
  disabled,
  note,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  note?: string | null;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <li className="flex items-start gap-4 py-4">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <label htmlFor={id} className="text-sm font-semibold">
          {label}
        </label>
        <p id={`${id}-description`} className="text-xs text-muted-foreground">
          {description}
        </p>
        {note ? <p className="text-xs font-medium text-rose">{note}</p> : null}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={`${id}-description`}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative mt-0.5 inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50",
          checked ? "bg-primary" : "bg-muted-foreground/30",
        )}
      >
        <span
          aria-hidden
          className={cn(
            "size-5 rounded-full bg-card shadow-sm transition-transform",
            checked ? "translate-x-[1.375rem]" : "translate-x-0.5",
          )}
        />
      </button>
    </li>
  );
}

/**
 * Formulario con el estado guardado como punto de partida.
 * @param props Automatizaciones guardadas y cierre al guardar.
 */
function AutomationsForm({
  saved,
  onSaved,
}: {
  saved: SeoAutomationsInput;
  onSaved: () => void;
}) {
  const t = useTranslations("seo.automations");
  const { brand } = useWorkspace();
  const errorMessage = useErrorMessage();
  const connection = useSeoConnection(brand.id);
  const save = useSaveSeoAutomations(brand.id);
  const [draft, setDraft] = useState(saved);
  const publishable = Boolean(connection.data && !connection.data.needsBlog);
  const connectionNote = connection.isPending
    ? t("connectionChecking")
    : connection.isError
      ? t("connectionError")
      : publishable
        ? null
        : t("connectionNeeded");

  const toggle = (field: Toggle) => (checked: boolean) =>
    setDraft((current) => ({ ...current, [field]: checked }));

  function submit() {
    save.mutate(draft, {
      onSuccess: ({ scheduled }) => {
        toast.success(
          scheduled > 0
            ? t("savedWithScheduled", { count: scheduled })
            : t("saved"),
        );
        onSaved();
      },
      onError: (error) => toast.error(errorMessage(error)),
    });
  }

  return (
    <>
      <div className="mt-6">
        <FrequencyPicker
          legend={t("frequencyLabel")}
          value={draft.postsPerWeek}
          onChange={(postsPerWeek) =>
            setDraft((current) => ({ ...current, postsPerWeek }))
          }
        />
      </div>
      <ul className="mt-4 divide-y divide-border">
        <AutomationSwitch
          label={t("ideaGenerationLabel")}
          description={t("ideaGenerationDescription")}
          checked={draft.autoIdeas}
          onChange={toggle("autoIdeas")}
        />
        <AutomationSwitch
          label={t("contentGenerationLabel")}
          description={t("contentGenerationDescription")}
          checked={draft.autoWrite}
          onChange={toggle("autoWrite")}
        />
        <AutomationSwitch
          label={t("approvalLabel")}
          description={t("approvalDescription")}
          checked={draft.autoApprove}
          disabled={!publishable && !draft.autoApprove}
          note={connectionNote}
          onChange={toggle("autoApprove")}
        />
      </ul>
      <Button
        variant="gradient"
        className="mt-4 w-full"
        disabled={save.isPending}
        onClick={submit}
      >
        {save.isPending ? (
          <Loader2 size={16} aria-hidden className="animate-spin" />
        ) : null}
        {t("save")}
      </Button>
    </>
  );
}

/**
 * Diálogo «Gestionar automatizaciones» del calendario SEO: ritmo semanal,
 * ideas cada lunes, redacción y aprobación automáticas.
 * @param props Apertura y cambio de apertura.
 */
export function AutomationsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("seo.automations");
  const { brand } = useWorkspace();
  const automations = useSeoAutomations(brand.id, open);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={t("title")}
        closeLabel={t("close")}
        className="w-[min(92vw,32rem)]"
      >
        {automations.isPending ? (
          <Loader2
            aria-label={t("loading")}
            className="mx-auto my-10 animate-spin text-muted-foreground"
          />
        ) : automations.isError ? (
          <div className="mt-4 flex items-center gap-3 text-sm text-destructive">
            {t("loadError")}
            <Button
              variant="outline"
              size="sm"
              onClick={() => void automations.refetch()}
            >
              {t("retry")}
            </Button>
          </div>
        ) : automations.data ? (
          <AutomationsForm
            key={JSON.stringify(automations.data)}
            saved={automations.data}
            onSaved={() => onOpenChange(false)}
          />
        ) : (
          <p className="mt-4 text-sm text-muted-foreground">
            {t("needsSetup")}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
