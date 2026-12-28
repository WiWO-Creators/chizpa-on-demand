"use client";
import { type AdAccountView, type AdCampaignView, type AdsRange, type AdsStatsView, lastDaysRange } from "@chizpa/shared";
import { ArrowRight, Loader2, Pause, Play, Plus, RefreshCw, SlidersHorizontal, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { useErrorMessage } from "../settings/use-error-message";
import { formatMoney, RANGE_PRESETS, type RangePreset, shortDay } from "./ads-format";
import { useAdsActions, useAdsStats, useCampaigns } from "./use-ads";

type Tab = "campaigns" | "analytics";
const PAUSABLE = new Set(["active", "pending_review", "with_issues"]);
const TOP_ADS = 5;
const STATUS_TONES: Partial<Record<AdCampaignView["status"], string>> = {
  active: "bg-success/10 text-success",
  pending_review: "bg-amber-500/10 text-amber-700",
  with_issues: "bg-amber-500/10 text-amber-700",
  billing_required: "bg-destructive/10 text-destructive",
  rejected: "bg-destructive/10 text-destructive",
};

/**
 * Selector de rango con presets.
 * @param props Preset activo y receptor.
 */
function RangeSelect({ value, onChange }: { value: RangePreset; onChange: (value: RangePreset) => void }) {
  const t = useTranslations("ads.manager");
  return (
    <label className="flex h-9 items-center gap-2 rounded-pill bg-muted pr-2 pl-3 text-sm">
      <span className="text-muted-foreground">{t("dateRange")}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value as RangePreset)}
        className="cursor-pointer bg-transparent font-semibold outline-none"
      >
        {(Object.keys(RANGE_PRESETS) as RangePreset[]).map((preset) => (
          <option key={preset} value={preset}>
            {t(`presets.${preset}`)}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * Estado vacío del gestor: invita a crear la primera campaña.
 * @param props Acción de crear.
 */
function EmptyCampaigns({ onCreate }: { onCreate: () => void }) {
  const t = useTranslations("ads.manager.empty");
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
      <SlidersHorizontal size={28} aria-hidden className="text-primary" />
      <p className="font-display text-xl font-semibold">{t("title")}</p>
      <p className="max-w-md text-sm text-muted-foreground">{t("body")}</p>
      <Button variant="gradient" size="sm" onClick={onCreate}>
        {t("cta")}
        <Plus size={16} aria-hidden />
      </Button>
    </div>
  );
}

/**
 * Tabla de campañas con métricas del rango y pausa/reanudación.
 * @param props Campañas, moneda y acción de estado.
 */
function CampaignTable({
  campaigns,
  currency,
  busyId,
  onToggle,
}: {
  campaigns: AdCampaignView[];
  currency: string;
  busyId: string | null;
  onToggle: (campaign: AdCampaignView) => void;
}) {
  const t = useTranslations("ads.manager");
  const locale = useLocale();
  const money = (minor: number) => formatMoney(minor, currency, locale);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[40rem] text-left text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b border-border">
            <th className="py-2 pr-3 font-medium">{t("columns.name")}</th>
            <th className="py-2 pr-3 font-medium">{t("columns.status")}</th>
            <th className="py-2 pr-3 text-right font-medium">{t("columns.spend")}</th>
            <th className="py-2 pr-3 text-right font-medium">{t("columns.budget")}</th>
            <th className="py-2 pr-3 text-right font-medium">{t("columns.clicks")}</th>
            <th className="py-2 text-right font-medium">
              <span className="sr-only">{t("columns.actions")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {campaigns.map((campaign) => {
            const pausable = PAUSABLE.has(campaign.status);
            const resumable = campaign.status === "paused";
            return (
              <tr key={campaign.id} className="border-b border-border last:border-0">
                <td className="max-w-64 truncate py-3 pr-3 font-semibold">{campaign.name}</td>
                <td className="py-3 pr-3">
                  <span className={cn("rounded-md px-2 py-0.5 text-xs font-medium", STATUS_TONES[campaign.status] ?? "bg-muted text-muted-foreground")}>
                    {t(`status.${campaign.status}`)}
                  </span>
                </td>
                <td className="py-3 pr-3 text-right tabular-nums">{money(campaign.spendMinor)}</td>
                <td className="py-3 pr-3 text-right tabular-nums">
                  {campaign.dailyBudget ? money(campaign.dailyBudget * 100) : "—"}
                </td>
                <td className="py-3 pr-3 text-right tabular-nums">{campaign.linkClicks.toLocaleString(locale)}</td>
                <td className="py-3 text-right">
                  {pausable || resumable ? (
                    <Button
                      variant="ghost"
                      size="icon"
                      disabled={busyId === campaign.id}
                      aria-label={t(pausable ? "pause" : "resume", { name: campaign.name })}
                      onClick={() => onToggle(campaign)}
                    >
                      {busyId === campaign.id ? (
                        <Loader2 size={16} aria-hidden className="animate-spin" />
                      ) : pausable ? (
                        <Pause size={16} aria-hidden />
                      ) : (
                        <Play size={16} aria-hidden />
                      )}
                    </Button>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Tarjeta de una métrica del rango.
 * @param props Etiqueta y valor ya formateado.
 */
function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-card border border-border bg-card p-4">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="font-display text-2xl font-semibold tabular-nums">{value}</span>
    </div>
  );
}

/**
 * Barras de gasto diario (CSS puro; una barra por día del rango).
 * @param props Serie diaria y moneda.
 */
function DailySpendChart({ stats }: { stats: AdsStatsView }) {
  const t = useTranslations("ads.analytics");
  const locale = useLocale();
  const max = Math.max(1, ...stats.daily.map((day) => day.spendMinor));
  const labelEvery = Math.max(1, Math.ceil(stats.daily.length / 8));
  return (
    <section className="flex flex-col gap-3 rounded-card border border-border bg-card p-4">
      <h3 className="text-sm font-semibold">{t("dailySpend")}</h3>
      <ol className="flex h-40 items-end gap-1" aria-label={t("dailySpend")}>
        {stats.daily.map((day, index) => (
          <li key={day.day} className="flex h-full min-w-0 flex-1 flex-col justify-end gap-1">
            <span
              title={`${shortDay(day.day)} · ${formatMoney(day.spendMinor, stats.currency, locale)}`}
              className="w-full rounded-t-sm bg-primary/70"
              style={{ height: `${Math.max(2, (day.spendMinor / max) * 100)}%` }}
            />
            <span className={cn("truncate text-center text-[10px] text-muted-foreground", index % labelEvery !== 0 && "invisible")}>
              {shortDay(day.day)}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * Pestaña de analítica: totales, gasto diario, aviso de pixel y mejores campañas.
 * @param props Marca, cuenta, rango y campañas del rango.
 */
function AnalyticsTab({
  brandId,
  account,
  range,
  campaigns,
}: {
  brandId: string;
  account: AdAccountView;
  range: AdsRange;
  campaigns: AdCampaignView[];
}) {
  const t = useTranslations("ads.analytics");
  const locale = useLocale();
  const stats = useAdsStats(brandId, range);
  const [pixelDismissed, setPixelDismissed] = useState(false);
  if (stats.isPending)
    return <Loader2 size={20} aria-label={t("loading")} className="mx-auto my-12 animate-spin text-muted-foreground" />;
  const summary = stats.data?.summary;
  const hasData = Boolean(summary && (summary.spendMinor > 0 || summary.impressions > 0));
  const money = (minor: number) => formatMoney(minor, account.currency, locale);
  const cpc = hasData && summary && summary.linkClicks > 0 ? money(summary.spendMinor / summary.linkClicks) : "—";
  const cpm = hasData && summary && summary.impressions > 0 ? money((summary.spendMinor / summary.impressions) * 1000) : "—";
  const top = [...campaigns].filter((campaign) => campaign.spendMinor > 0).sort((a, b) => b.linkClicks - a.linkClicks).slice(0, TOP_ADS);
  return (
    <div className="flex flex-col gap-4">
      <h2 className="font-display text-xl font-semibold">{t("statistics")}</h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label={t("totalSpend")} value={hasData && summary ? money(summary.spendMinor) : "—"} />
        <StatCard label={t("linkClicks")} value={hasData && summary ? summary.linkClicks.toLocaleString(locale) : "—"} />
        <StatCard label={t("cpc")} value={cpc} />
        <StatCard label={t("cpm")} value={cpm} />
      </div>
      {stats.data ? <DailySpendChart stats={stats.data} /> : null}
      {!account.pixelId && !pixelDismissed ? (
        <div className="flex items-start justify-between gap-3 rounded-card bg-primary/5 p-4 text-sm">
          <p>
            <strong className="font-semibold">{t("pixel.title")}</strong> {t("pixel.body")}{" "}
            <a
              href="https://www.facebook.com/events_manager2"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-semibold text-primary underline-offset-2 hover:underline"
            >
              {t("pixel.cta")}
              <ArrowRight size={14} aria-hidden />
            </a>
          </p>
          <Button variant="ghost" size="icon" className="size-7" aria-label={t("pixel.dismiss")} onClick={() => setPixelDismissed(true)}>
            <X size={14} aria-hidden />
          </Button>
        </div>
      ) : null}
      <section className="flex flex-col gap-2 rounded-card border border-border bg-card p-4">
        <h3 className="text-sm font-semibold">{t("topTitle")}</h3>
        {top.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t("topEmpty")}</p>
        ) : (
          <ol className="flex flex-col divide-y divide-border">
            {top.map((campaign) => (
              <li key={campaign.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="truncate font-medium">{campaign.name}</span>
                <span className="shrink-0 text-muted-foreground tabular-nums">
                  {t("topLine", { clicks: campaign.linkClicks.toLocaleString(locale), spend: money(campaign.spendMinor) })}
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

/**
 * Gestor de campañas: pestañas Campañas/Analítica sobre la cuenta elegida.
 * @param props Marca, cuenta publicitaria y acción para abrir el asistente.
 */
export function AdsManager({ brandId, account, onCreate }: { brandId: string; account: AdAccountView; onCreate: () => void }) {
  const t = useTranslations("ads.manager");
  const errorMessage = useErrorMessage();
  const [tab, setTab] = useState<Tab>("campaigns");
  const [preset, setPreset] = useState<RangePreset>("lastWeek");
  const range = lastDaysRange(RANGE_PRESETS[preset], account.timezone ?? "UTC");
  const campaigns = useCampaigns(brandId, range);
  const { setCampaignStatus, sync } = useAdsActions(brandId);
  const list = campaigns.data?.campaigns ?? [];

  const toggle = (campaign: AdCampaignView) => {
    const status = PAUSABLE.has(campaign.status) ? "paused" : "active";
    setCampaignStatus.mutate(
      { campaignId: campaign.id, status },
      {
        onSuccess: () => toast.success(t(status === "paused" ? "pausedToast" : "resumedToast", { name: campaign.name })),
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  };
  const refresh = () =>
    sync.mutate(undefined, {
      onSuccess: () => toast.success(t("syncQueued")),
      onError: (error) => toast.error(errorMessage(error)),
    });

  return (
    <div className="flex flex-col gap-4">
      <div role="tablist" aria-label={t("tabsLabel")} className="flex w-fit gap-1 rounded-pill bg-muted p-1">
        {(["campaigns", "analytics"] as const).map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            onClick={() => setTab(value)}
            className={cn(
              "cursor-pointer rounded-pill px-3 py-1.5 text-sm transition-colors",
              tab === value ? "bg-card font-semibold shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t(`tabs.${value}`)}
          </button>
        ))}
      </div>
      <section className="flex flex-col gap-4 rounded-card bg-card p-4 sm:p-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-display text-2xl font-semibold">{t("title")}</h1>
          <div className="flex flex-wrap items-center gap-2">
            <RangeSelect value={preset} onChange={setPreset} />
            <Button variant="ghost" size="icon" aria-label={t("sync")} disabled={sync.isPending} onClick={refresh}>
              <RefreshCw size={16} aria-hidden className={cn(sync.isPending && "animate-spin")} />
            </Button>
            <Button variant="outline" size="sm" onClick={onCreate}>
              {t("create")}
            </Button>
          </div>
        </header>
        {campaigns.isPending ? (
          <Loader2 size={20} aria-label={t("loading")} className="mx-auto my-12 animate-spin text-muted-foreground" />
        ) : campaigns.isError ? (
          <div role="alert" className="flex flex-col items-center gap-3 py-10 text-sm text-destructive">
            {t("loadError")}
            <Button variant="outline" size="sm" onClick={() => void campaigns.refetch()}>
              {t("retry")}
            </Button>
          </div>
        ) : tab === "analytics" ? (
          <AnalyticsTab brandId={brandId} account={account} range={range} campaigns={list} />
        ) : list.length === 0 ? (
          <EmptyCampaigns onCreate={onCreate} />
        ) : (
          <CampaignTable
            campaigns={list}
            currency={campaigns.data.currency ?? account.currency}
            busyId={setCampaignStatus.isPending ? (setCampaignStatus.variables?.campaignId ?? null) : null}
            onToggle={toggle}
          />
        )}
      </section>
    </div>
  );
}
