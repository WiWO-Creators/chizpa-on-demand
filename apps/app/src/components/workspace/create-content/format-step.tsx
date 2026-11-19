"use client";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { ASPECT_RATIO_OPTIONS, type AspectRatioId } from "@/lib/create-content";

interface FormatStepProps {
  ratios: readonly AspectRatioId[];
  ratio: AspectRatioId;
  onRatio: (ratio: AspectRatioId) => void;
  /** Etiqueta del selector numérico: imágenes, slides o segundos. */
  amountLabel: "count" | "slides" | "duration";
  amounts: readonly number[];
  amount: number;
  onAmount: (amount: number) => void;
}

/** Proporción de la miniatura que dibuja cada formato. */
function ratioStyle(ratio: string): { aspectRatio: string } {
  return { aspectRatio: ratio.replace(":", " / ") };
}

/**
 * Elección de formato (proporción) y de una cantidad: imágenes, slides o
 * segundos de video.
 * @param props Opciones permitidas, valores actuales y receptores.
 */
export function FormatStep({
  ratios,
  ratio,
  onRatio,
  amountLabel,
  amounts,
  amount,
  onAmount,
}: FormatStepProps) {
  const t = useTranslations("createContent.format");
  const options = ASPECT_RATIO_OPTIONS.filter((option) =>
    ratios.includes(option.id),
  );
  return (
    <div className="flex flex-col gap-6">
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-3 text-sm font-medium">{t("ratio")}</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {options.map((option) => (
            <button
              key={option.id}
              type="button"
              aria-pressed={ratio === option.id}
              onClick={() => onRatio(option.id)}
              className={cn(
                "flex cursor-pointer flex-col items-center gap-3 rounded-card border border-border p-4 transition-colors hover:bg-muted",
                ratio === option.id &&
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
        <legend className="mb-3 text-sm font-medium">{t(amountLabel)}</legend>
        <div className="flex w-fit flex-wrap gap-1 rounded-pill bg-muted p-1">
          {amounts.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={amount === value}
              onClick={() => onAmount(value)}
              className={cn(
                "min-w-10 cursor-pointer rounded-pill px-3 py-1 text-sm tabular-nums text-muted-foreground hover:text-foreground",
                amount === value && "bg-card text-foreground shadow-sm",
              )}
            >
              {amountLabel === "duration" ? t("seconds", { value }) : value}
            </button>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
