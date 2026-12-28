"use client";
import { SEO_POSTS_PER_WEEK_MAX } from "@chizpa/shared";
import { cn } from "@/lib/cn";

const FREQUENCIES = Array.from(
  { length: SEO_POSTS_PER_WEEK_MAX },
  (_, index) => index + 1,
);

/**
 * Selector de artículos por semana (1 a `SEO_POSTS_PER_WEEK_MAX`).
 * @param props Leyenda, valor, cambio y texto de ayuda opcional.
 */
export function FrequencyPicker({
  legend,
  value,
  onChange,
  hint,
}: {
  legend: string;
  value: number;
  onChange: (value: number) => void;
  hint?: string;
}) {
  return (
    <fieldset>
      <legend className="text-sm font-semibold">{legend}</legend>
      <div className="mt-3 grid grid-cols-7 gap-2">
        {FREQUENCIES.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={value === option}
            onClick={() => onChange(option)}
            className={cn(
              "h-11 cursor-pointer rounded-xl border text-sm font-semibold tabular-nums transition-colors",
              value === option
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-card hover:bg-muted",
            )}
          >
            {option}
          </button>
        ))}
      </div>
      {hint ? (
        <p className="mt-2 text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </fieldset>
  );
}
