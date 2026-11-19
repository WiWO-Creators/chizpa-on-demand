import { useTranslations } from "next-intl";

const RADIUS = 18;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/**
 * Anillo con el porcentaje del Brand DNA Score.
 * @param props Score de 0 a 100.
 */
export function ScoreRing({ score }: { score: number }) {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  return (
    <span
      className="relative flex size-12 shrink-0 items-center justify-center"
      aria-hidden
    >
      <svg viewBox="0 0 44 44" className="absolute inset-0 -rotate-90">
        <circle
          cx="22"
          cy="22"
          r={RADIUS}
          fill="none"
          strokeWidth="4"
          className="stroke-muted"
        />
        <circle
          cx="22"
          cy="22"
          r={RADIUS}
          fill="none"
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={CIRCUMFERENCE}
          strokeDashoffset={CIRCUMFERENCE * (1 - clamped / 100)}
          className="stroke-success transition-[stroke-dashoffset] duration-500 motion-reduce:transition-none"
        />
      </svg>
      <span className="text-[11px] font-semibold text-success tabular-nums">
        {clamped}%
      </span>
    </span>
  );
}

/**
 * Tarjeta del Brand DNA Score con la siguiente mejora sugerida.
 * @param props Score y texto de la sugerencia (si hay).
 */
export function ScoreCard({ score, hint }: { score: number; hint?: string }) {
  const t = useTranslations("brandDna");
  return (
    <div
      className="flex items-center gap-4 rounded-card border border-border bg-card p-4"
      role="status"
      aria-label={t("scoreLabel", { score: Math.round(score) })}
    >
      <ScoreRing score={score} />
      <div className="min-w-0">
        <p className="font-semibold">{t("score")}</p>
        {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
      </div>
    </div>
  );
}
