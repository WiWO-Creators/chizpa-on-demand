"use client";
import { useFormatter, useTranslations } from "next-intl";
import { HEATMAP_THRESHOLDS, heatmapLevel } from "@chizpa/shared";

/** Color de cada intensidad, de 0 a 4. */
const LEVEL_CLASS = [
  "bg-muted",
  "bg-purple/25",
  "bg-purple/50",
  "bg-purple/75",
  "bg-purple",
] as const;

const DAY_MS = 86_400_000;

/**
 * Días `YYYY-MM-DD` del año, precedidos de huecos para empezar la grilla en domingo.
 * @param year Año calendario.
 * @returns Celdas en orden; null es un hueco.
 */
function yearCells(year: number): (string | null)[] {
  const start = Date.UTC(year, 0, 1);
  const end = Date.UTC(year + 1, 0, 1);
  const padding: null[] = Array.from(
    { length: new Date(start).getUTCDay() },
    () => null,
  );
  const days = Array.from(
    { length: Math.round((end - start) / DAY_MS) },
    (_, index) => new Date(start + index * DAY_MS).toISOString().slice(0, 10),
  );
  return [...padding, ...days];
}

interface ContributionHeatmapProps {
  year: number;
  contributions: Record<string, number>;
  total: number;
}

/** Heatmap anual de creaciones, una columna por semana. */
export function ContributionHeatmap({
  year,
  contributions,
  total,
}: ContributionHeatmapProps) {
  const t = useTranslations("settings.workspace.stats.heatmap");
  const format = useFormatter();

  return (
    <figure className="grid gap-2">
      <figcaption className="text-sm text-muted-foreground">
        {t("summary", { count: total, year })}
      </figcaption>
      <div className="overflow-x-auto pb-1">
        <div
          role="img"
          aria-label={t("label", { year })}
          className="grid w-max grid-flow-col grid-rows-7 gap-[3px]"
        >
          {yearCells(year).map((day, index) => {
            if (!day) return <span key={`pad-${index}`} className="size-2.5" />;
            const count = contributions[day] ?? 0;
            const label = t("cellTooltip", {
              date: format.dateTime(new Date(`${day}T12:00:00Z`), {
                dateStyle: "medium",
                timeZone: "UTC",
              }),
              count,
            });
            return (
              <span
                key={day}
                title={label}
                className={`size-2.5 rounded-[3px] ${LEVEL_CLASS[heatmapLevel(count)]}`}
              />
            );
          })}
        </div>
      </div>
      <div className="flex items-center justify-end gap-1 text-xs text-muted-foreground">
        <span>{t("less")}</span>
        {HEATMAP_THRESHOLDS.map((_, level) => (
          <span
            key={level}
            title={t(`level${level}`)}
            className={`size-2.5 rounded-[3px] ${LEVEL_CLASS[level]}`}
          />
        ))}
        <span>{t("more")}</span>
      </div>
    </figure>
  );
}
