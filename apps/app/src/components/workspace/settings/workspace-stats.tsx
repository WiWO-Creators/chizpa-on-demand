"use client";
import { useQuery } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import {
  agencySavings,
  workspaceLevel,
  type WorkspaceStats as Stats,
} from "@chizpa/shared";
import { apiFetch } from "@/lib/api-client";
import { useWorkspace } from "../context";
import { ContributionHeatmap } from "./contribution-heatmap";

/**
 * Estadísticas del equipo para un año.
 * @param teamId Equipo.
 * @param year Año del heatmap.
 */
function useWorkspaceStats(teamId: string, year: number) {
  return useQuery({
    queryKey: ["workspace-stats", teamId, year],
    queryFn: () => apiFetch<Stats>(`/api/teams/${teamId}/stats?year=${year}`),
    staleTime: 5 * 60_000,
  });
}

interface StatCardProps {
  label: string;
  value: string;
  hint?: string;
  tone: string;
}

/** Tarjeta con una cifra destacada. */
function StatCard({ label, value, hint, tone }: StatCardProps) {
  return (
    <div className="grid flex-1 gap-2 rounded-2xl border-2 border-dashed border-border p-2.5 text-center">
      <span className="text-sm font-medium text-muted-foreground" title={hint}>
        {label}
        {hint ? <span aria-hidden> ⓘ</span> : null}
      </span>
      <span
        className={`rounded-xl px-3 py-2 text-2xl font-bold tabular-nums ${tone}`}
      >
        {value}
      </span>
    </div>
  );
}

/** Racha, nivel, piezas creadas, ahorro estimado y heatmap del año. */
export function WorkspaceStats() {
  const t = useTranslations("settings.workspace.stats");
  const format = useFormatter();
  const { team, brand } = useWorkspace();
  const year = new Date().getFullYear();
  const { data, isPending, isError } = useWorkspaceStats(team.id, year);

  if (isPending)
    return (
      <div className="h-72 animate-pulse rounded-2xl bg-muted" aria-busy />
    );
  if (isError)
    return <p className="text-sm text-muted-foreground">{t("error")}</p>;

  const counts = data.brands.find((row) => row.brandId === brand.id) ?? {
    total: 0,
    video: 0,
  };
  const level = workspaceLevel(counts.total);
  const savings = agencySavings(counts);
  const hours = Math.floor(savings.minutes / 60);
  const minutes = savings.minutes % 60;
  const durationKey =
    hours === 0
      ? "durationMinutes"
      : minutes === 0
        ? "durationHours"
        : "duration";

  return (
    <section aria-label={t("title")} className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="rounded-full bg-cream px-3 py-1.5 font-medium text-orange">
          <span aria-hidden>🔥 </span>
          {data.streak === 0
            ? t("streakStart")
            : t("streakDays", { count: data.streak })}
        </span>
        <span className="rounded-full bg-muted px-3 py-1.5 text-sm font-medium">
          {t(`levels.${level.id}`)} <span aria-hidden>{level.emoji}</span>
        </span>
      </div>
      <div className="flex flex-wrap gap-4">
        <StatCard
          label={t("assetsCreated")}
          value={format.number(counts.total)}
          tone="bg-cream text-orange"
        />
        <StatCard
          label={t("savedTime")}
          value={t(durationKey, { hours, minutes })}
          hint={t("avgAgencyRates")}
          tone="bg-lime-soft text-lime-ink"
        />
        <StatCard
          label={t("savedMoney")}
          value={format.number(savings.usd, {
            style: "currency",
            currency: "USD",
            maximumFractionDigits: 0,
          })}
          hint={t("avgAgencyRates")}
          tone="bg-blush text-rose"
        />
      </div>
      <ContributionHeatmap
        year={data.year}
        contributions={data.contributions}
        total={data.totalContributions}
      />
    </section>
  );
}
