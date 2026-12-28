"use client";
import { useMutation } from "@tanstack/react-query";
import { Loader2, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { agentFetch } from "@/lib/agent/client";
import { cn } from "@/lib/cn";
import { MAX_BRIEF_CHARS, type IdeaKind } from "@/lib/create-content";

interface ContentIdea {
  title: string;
  description: string;
}

interface BriefStepProps {
  brandId: string;
  kind: IdeaKind;
  brief: string;
  onBrief: (brief: string) => void;
  maxChars?: number;
  /** Se puede dejar vacío. */
  optional?: boolean;
  /** Pide el guion literal (AI UGC) en vez de una idea. */
  script?: boolean;
}

/**
 * Brief del contenido: ideas generadas para la marca o texto propio.
 * @param props Marca, tipo de contenido, brief actual y límites.
 */
export function BriefStep({
  brandId,
  kind,
  brief,
  onBrief,
  maxChars = MAX_BRIEF_CHARS,
  optional = false,
  script = false,
}: BriefStepProps) {
  const t = useTranslations("createContent.brief");
  const [seed, setSeed] = useState(0);
  const ideas = useMutation({
    mutationFn: (nextSeed: number) =>
      agentFetch<{ ideas: ContentIdea[] }>(
        brandId,
        `/v1/brands/${brandId}/ideas`,
        { method: "POST", body: JSON.stringify({ kind, seed: nextSeed }) },
      ),
  });

  /** Pide una nueva tanda de ideas distinta a la anterior. */
  function refresh() {
    const next = ideas.data ? seed + 1 : seed;
    setSeed(next);
    ideas.mutate(next);
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">{t("ideas")}</p>
        <Button
          variant="outline"
          size="sm"
          onClick={refresh}
          disabled={ideas.isPending}
        >
          {ideas.isPending ? (
            <Loader2 size={14} className="animate-spin" aria-hidden />
          ) : (
            <RefreshCw size={14} aria-hidden />
          )}
          {ideas.data ? t("moreIdeas") : t("generateIdeas")}
        </Button>
      </div>
      {ideas.isError && (
        <p className="text-sm text-destructive">{t("ideasError")}</p>
      )}
      {ideas.data && (
        <ul className="flex flex-col gap-2">
          {ideas.data.ideas.map((idea) => {
            const text = `${idea.title}. ${idea.description}`;
            return (
              <li key={idea.title}>
                <button
                  type="button"
                  aria-pressed={brief === text}
                  onClick={() => onBrief(text)}
                  className={cn(
                    "w-full cursor-pointer rounded-card border border-border p-3 text-left transition-colors hover:bg-muted",
                    brief === text &&
                      "border-primary bg-lavender hover:bg-lavender",
                  )}
                >
                  <span className="block text-sm font-medium">
                    {idea.title}
                  </span>
                  <span className="block text-sm text-muted-foreground">
                    {idea.description}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <label className="flex flex-col gap-2">
        <span className="flex items-baseline justify-between gap-2 text-sm font-medium">
          {script ? t("script") : t("own")}
          {optional && (
            <span className="text-xs font-normal text-muted-foreground">
              {t("optional")}
            </span>
          )}
        </span>
        <textarea
          value={brief}
          onChange={(event) => onBrief(event.target.value)}
          maxLength={maxChars}
          rows={4}
          placeholder={
            script ? t("placeholder.script") : t(`placeholder.${kind}`)
          }
          className="resize-none rounded-card border border-border bg-card p-3 text-sm outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20"
        />
      </label>
    </div>
  );
}
