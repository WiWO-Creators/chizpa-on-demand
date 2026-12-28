"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { apiFetch } from "@/lib/api-client";
import { cn } from "@/lib/cn";

const SURVEY_PATH = "/api/me/surveys/getting-started";
const SURVEY_KEY = ["survey", "getting_started"] as const;
const SCORES = [1, 2, 3, 4, 5] as const;

type Answer = { score?: number; comment?: string; dismissed?: true };
type Step = "rate" | "comment" | "thanks";

/**
 * Encuesta corta de primeros pasos: nota de 1 a 5, comentario opcional y
 * agradecimiento. Solo aparece si el servidor la marca pendiente.
 */
export function GettingStartedSurvey() {
  const t = useTranslations("feedback");
  const queryClient = useQueryClient();
  const pending = useQuery({
    queryKey: SURVEY_KEY,
    queryFn: () => apiFetch<{ pending: boolean }>(SURVEY_PATH),
    staleTime: Infinity,
  });
  const [step, setStep] = useState<Step>("rate");
  const [score, setScore] = useState<number | null>(null);
  const [comment, setComment] = useState("");
  const answer = useMutation({
    mutationFn: (body: Answer) => apiFetch(SURVEY_PATH, { method: "PUT", body: JSON.stringify(body) }),
    onError: () => toast.error(t("error")),
  });

  // Tras la nota la caché ya dice "respondida": si el chat se vuelve a montar no reaparece.
  const [closed, setClosed] = useState(false);
  const visible = !closed && (pending.data?.pending || step !== "rate");
  if (!visible) return null;

  function markAnswered() {
    queryClient.setQueryData(SURVEY_KEY, { pending: false });
  }

  function dismiss() {
    if (step === "rate") answer.mutate({ dismissed: true });
    markAnswered();
    setClosed(true);
  }

  function rate(value: number) {
    setScore(value);
    if (step === "rate") setStep("comment");
    answer.mutate({ score: value });
    markAnswered();
  }

  function sendComment() {
    const text = comment.trim();
    if (text && score) answer.mutate({ score, comment: text });
    setStep("thanks");
  }

  return (
    <section aria-label={t("sectionAria")} className="relative w-full max-w-sm rounded-2xl border border-border bg-background p-4 text-left shadow-sm">
      <button
        type="button"
        onClick={dismiss}
        aria-label={t("dismissAria")}
        className="absolute right-2 top-2 rounded-full p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        <X size={14} aria-hidden />
      </button>
      {step === "thanks" ? (
        <div className="pr-6">
          <p className="text-sm font-semibold">{t("thanksTitle")}</p>
          <p className="text-sm text-muted-foreground">{t("thanksDescription")}</p>
        </div>
      ) : (
        <div className="grid gap-3">
          <div className="pr-6">
            <p className="text-sm font-semibold">{t("title")}</p>
            <p className="text-sm text-muted-foreground">{t("description")}</p>
          </div>
          <div className="flex gap-1.5" role="group" aria-label={t("sectionAria")}>
            {SCORES.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => rate(value)}
                aria-pressed={score === value}
                aria-label={t("rateAria", { value })}
                className={cn(
                  "h-9 flex-1 rounded-full border text-sm font-medium transition-colors",
                  score === value ? "border-primary bg-lavender text-purple-deep" : "border-border hover:border-primary hover:bg-lavender",
                )}
              >
                {value}
              </button>
            ))}
          </div>
          {step === "comment" ? (
            <div className="grid gap-2">
              <label htmlFor="survey-comment" className="text-sm font-medium">
                {t("improveLabel")}
              </label>
              <Textarea
                id="survey-comment"
                rows={3}
                maxLength={1000}
                value={comment}
                onChange={(event) => setComment(event.target.value)}
                placeholder={t("improvePlaceholder")}
              />
              <Button size="sm" className="justify-self-end" onClick={sendComment} disabled={answer.isPending}>
                {t("send")}
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
