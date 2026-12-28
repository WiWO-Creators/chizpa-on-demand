"use client";
import { REVISION_PROMPT_MAX_CHARS } from "@chizpa/shared";
import { Sparkles } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { cn } from "@/lib/cn";

interface EmailRevisionFormProps {
  /** Recibe las instrucciones válidas para pedir la versión revisada. */
  onRevise: (instructions: string) => void;
}

/**
 * Revisión de un email por prompt: el usuario describe los cambios y Chizpita
 * crea una versión nueva conservando el original.
 * @param props Receptor de las instrucciones.
 */
export function EmailRevisionForm({ onRevise }: EmailRevisionFormProps) {
  const t = useTranslations("library.revision");
  const format = useFormatter();
  const id = useId();
  const [prompt, setPrompt] = useState("");
  const tooLong = prompt.length > REVISION_PROMPT_MAX_CHARS;
  const ready = prompt.trim().length > 0 && !tooLong;

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (ready) onRevise(prompt.trim());
  }

  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-2 rounded-2xl border border-border p-4"
    >
      <label htmlFor={id} className="font-semibold">
        {t("title")}
      </label>
      <p id={`${id}-hint`} className="text-sm text-muted-foreground">
        {t("hint")}
      </p>
      <Textarea
        id={id}
        value={prompt}
        onChange={(event) => setPrompt(event.target.value)}
        placeholder={t("placeholder")}
        aria-describedby={`${id}-hint ${id}-count`}
        aria-invalid={tooLong}
      />
      <div className="flex items-center justify-between gap-2 text-xs">
        {tooLong ? (
          <p role="alert" className="font-medium text-destructive">
            {t("tooLong", { max: REVISION_PROMPT_MAX_CHARS })}
          </p>
        ) : (
          <span />
        )}
        <p
          id={`${id}-count`}
          className={cn(
            "shrink-0 tabular-nums",
            tooLong ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {format.number(prompt.length)}/
          {format.number(REVISION_PROMPT_MAX_CHARS)}
        </p>
      </div>
      <Button type="submit" size="sm" disabled={!ready} className="self-end">
        <Sparkles size={14} aria-hidden />
        {t("submit")}
      </Button>
    </form>
  );
}
