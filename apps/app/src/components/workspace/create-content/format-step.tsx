"use client";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import {
  ASPECT_RATIO_OPTIONS,
  MAX_IMAGES,
  type AspectRatioOption,
} from "@/lib/create-content";

interface FormatStepProps {
  ratio: AspectRatioOption;
  count: number;
  onRatio: (ratio: AspectRatioOption) => void;
  onCount: (count: number) => void;
}

/** Proporción de la miniatura que dibuja cada formato. */
function ratioStyle(ratio: string): { aspectRatio: string } {
  return { aspectRatio: ratio.replace(":", " / ") };
}

/**
 * Elección de formato (proporción) y cantidad de imágenes.
 * @param props Valores actuales y receptores.
 */
export function FormatStep({
  ratio,
  count,
  onRatio,
  onCount,
}: FormatStepProps) {
  const t = useTranslations("createContent.format");
  return (
    <div className="flex flex-col gap-6">
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-3 text-sm font-medium">{t("ratio")}</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {ASPECT_RATIO_OPTIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              aria-pressed={ratio.id === option.id}
              onClick={() => onRatio(option)}
              className={cn(
                "flex cursor-pointer flex-col items-center gap-3 rounded-card border border-border p-4 transition-colors hover:bg-muted",
                ratio.id === option.id &&
                  "border-primary bg-lavender text-purple-deep hover:bg-lavender",
              )}
            >
              <span className="grid h-14 w-full place-items-center">
                <span
                  className="max-h-14 w-full max-w-14 rounded-md border-2 border-current"
                  style={ratioStyle(option.ratio)}
                />
              </span>
              <span className="text-sm font-medium">
                {t(`ratios.${option.id}`)}
              </span>
              <span className="text-xs text-muted-foreground">
                {option.ratio}
              </span>
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-3 text-sm font-medium">{t("count")}</legend>
        <div className="flex w-fit gap-1 rounded-pill bg-muted p-1">
          {Array.from({ length: MAX_IMAGES }, (_, i) => i + 1).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={count === value}
              onClick={() => onCount(value)}
              className={cn(
                "min-w-10 cursor-pointer rounded-pill px-3 py-1 text-sm tabular-nums text-muted-foreground hover:text-foreground",
                count === value && "bg-card text-foreground shadow-sm",
              )}
            >
              {value}
            </button>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
