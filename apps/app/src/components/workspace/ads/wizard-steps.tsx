"use client";
import {
  AD_CALLS_TO_ACTION,
  AD_HEADLINE_MAX,
  AD_MAX_CREATIVES,
  AD_OPTIMIZATIONS,
  AD_PRIMARY_TEXT_MAX,
  type AdAccountView,
  type AdCampaignView,
  type AdCopy,
  type AdDraftState,
  type AdLaunchProblem,
} from "@chizpa/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, Info, Lightbulb, Loader2, Minus, Plus, RefreshCw, Sparkles } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { apiFetch } from "@/lib/api-client";
import type { AssetView } from "@/lib/assets";
import { cn } from "@/lib/cn";
import { UploadTile } from "../library/upload-tile";
import { useLibraryActions } from "../library/use-library";
import { useErrorMessage } from "../settings/use-error-message";
import { AD_COUNTRY_CHOICES, countryName, formatMoney, isEuCountry } from "./ads-format";
import { adsKey, useAdDraftActions } from "./use-ads";

const ASSET_LIMIT = 60;
type Patch = (patch: Partial<AdDraftState>) => void;

/**
 * Assets listos de la marca que se pueden usar como creativos.
 * @param brandId Marca.
 * @param type Imágenes o videos.
 */
export function useAdAssets(brandId: string, type: "image" | "video") {
  return useQuery({
    queryKey: [...adsKey(brandId), "assets", type],
    queryFn: () => apiFetch<{ assets: AssetView[] }>(`/api/brands/${brandId}/assets?type=${type}&status=ready&limit=${ASSET_LIMIT}`),
  });
}

/**
 * Tarjeta seleccionable (opción de radio con título y descripción).
 * @param props Estado, textos y acción.
 */
function ChoiceCard({ selected, title, body, onSelect, disabled }: { selected: boolean; title: string; body: string; onSelect: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        "flex cursor-pointer flex-col gap-1 rounded-card border p-4 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        selected ? "border-primary bg-primary/5" : "border-border hover:bg-muted",
      )}
    >
      <span className="text-sm font-semibold">{title}</span>
      <span className="text-sm text-muted-foreground">{body}</span>
    </button>
  );
}

/**
 * Paso 1: campaña nueva recomendada o un conjunto dentro de una campaña existente.
 * @param props Estado, campañas existentes y receptor de cambios.
 */
export function StructureStep({ state, campaigns, onChange }: { state: AdDraftState; campaigns: AdCampaignView[]; onChange: Patch }) {
  const t = useTranslations("ads.wizard.structure");
  const usable = campaigns.filter((campaign) => !["deleted", "archived", "completed"].includes(campaign.status));
  return (
    <div className="flex flex-col gap-4">
      <div role="radiogroup" aria-label={t("title")} className="grid gap-2">
        <ChoiceCard
          selected={state.structure === "recommended"}
          title={t("recommended.title")}
          body={t("recommended.body")}
          onSelect={() => onChange({ structure: "recommended", existingCampaignId: null })}
        />
        <ChoiceCard
          selected={state.structure === "existing"}
          title={t("existing.title")}
          body={usable.length > 0 ? t("existing.body") : t("existing.none")}
          disabled={usable.length === 0}
          onSelect={() => onChange({ structure: "existing", existingCampaignId: usable[0]?.id ?? null })}
        />
      </div>
      {state.structure === "existing" ? (
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          {t("existing.select")}
          <select
            value={state.existingCampaignId ?? ""}
            onChange={(event) => onChange({ existingCampaignId: event.target.value || null })}
            className="h-11 rounded-xl border border-border bg-card px-3 font-normal"
          >
            {usable.map((campaign) => (
              <option key={campaign.id} value={campaign.id}>
                {campaign.name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          {t("name")}
          <Input value={state.name} maxLength={200} placeholder={t("namePlaceholder")} onChange={(event) => onChange({ name: event.target.value })} />
        </label>
      )}
    </div>
  );
}

/**
 * Paso 2: elegir hasta cinco imágenes o videos de la Library (o subir nuevos).
 * @param props Marca, estado, URL por defecto y receptor de cambios.
 */
export function CreativesStep({ brandId, state, defaultUrl, onChange }: { brandId: string; state: AdDraftState; defaultUrl: string; onChange: Patch }) {
  const t = useTranslations("ads.wizard.creatives");
  const errorMessage = useErrorMessage();
  const client = useQueryClient();
  const [type, setType] = useState<"image" | "video">("image");
  const assets = useAdAssets(brandId, type);
  const { upload } = useLibraryActions(brandId);
  const selected = state.creatives.map((creative) => creative.assetId);

  const toggle = (assetId: string) => {
    if (selected.includes(assetId)) return onChange({ creatives: state.creatives.filter((creative) => creative.assetId !== assetId) });
    if (selected.length >= AD_MAX_CREATIVES) return toast.error(t("max", { max: AD_MAX_CREATIVES }));
    const creative: AdCopy = { assetId, primaryText: "", headline: "", callToAction: "LEARN_MORE", url: defaultUrl };
    onChange({ creatives: [...state.creatives, creative] });
  };
  const onFiles = (files: File[]) =>
    upload.mutate(files, {
      onSuccess: () => toast.success(t("uploaded")),
      onError: (error) => toast.error(errorMessage(error)),
      onSettled: () => client.invalidateQueries({ queryKey: [...adsKey(brandId), "assets"] }),
    });
  const list = (assets.data?.assets ?? []).filter((asset) => asset.thumbUrl ?? asset.url);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div role="tablist" className="flex gap-1 rounded-pill bg-muted p-1">
          {(["image", "video"] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={type === value}
              onClick={() => setType(value)}
              className={cn("cursor-pointer rounded-pill px-3 py-1 text-sm", type === value ? "bg-card font-semibold shadow-sm" : "text-muted-foreground")}
            >
              {t(`tabs.${value}`)}
            </button>
          ))}
        </div>
        <span className="text-xs text-muted-foreground">{t("count", { count: selected.length, max: AD_MAX_CREATIVES })}</span>
      </div>
      <ul className="grid grid-cols-3 gap-2">
        <li className="aspect-square">
          <UploadTile uploading={upload.isPending} onFiles={onFiles} />
        </li>
        {assets.isPending ? (
          <li className="col-span-2 flex items-center justify-center">
            <Loader2 size={18} aria-label={t("loading")} className="animate-spin text-muted-foreground" />
          </li>
        ) : null}
        {list.map((asset) => {
          const index = selected.indexOf(asset.id);
          return (
            <li key={asset.id} className="aspect-square">
              <button
                type="button"
                aria-pressed={index >= 0}
                aria-label={asset.title ?? t("asset")}
                onClick={() => toggle(asset.id)}
                className={cn("relative size-full cursor-pointer overflow-hidden rounded-xl border-2", index >= 0 ? "border-primary" : "border-transparent")}
              >
                <img src={asset.thumbUrl ?? asset.url} alt="" className="size-full object-cover" />
                {index >= 0 ? (
                  <span className="absolute top-1.5 right-1.5 flex size-6 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
                    {index + 1}
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
      {!assets.isPending && list.length === 0 ? <p className="text-center text-sm text-muted-foreground">{t("empty")}</p> : null}
    </div>
  );
}

/**
 * Campo de texto del anuncio con contador y regeneración por IA.
 * @param props Marca, campo, valor, límite y receptor.
 */
function CopyField({
  brandId,
  field,
  value,
  limit,
  onChange,
}: {
  brandId: string;
  field: "primaryText" | "headline";
  value: string;
  limit: number;
  onChange: (value: string) => void;
}) {
  const t = useTranslations("ads.wizard.copy");
  const errorMessage = useErrorMessage();
  const { regenerate } = useAdDraftActions(brandId);
  const [seed, setSeed] = useState(0);
  const id = `ad-${field}`;
  const Control = field === "primaryText" ? Textarea : Input;
  const run = () =>
    regenerate.mutate(
      { field, current: value, seed },
      { onSuccess: ({ text }) => onChange(text), onError: (error) => toast.error(errorMessage(error)), onSettled: () => setSeed((current) => (current + 1) % 50) },
    );
  return (
    <div className="flex flex-col gap-1.5 rounded-card bg-muted/60 p-3">
      <label htmlFor={id} className="text-sm font-semibold">
        {t(field)}
      </label>
      <Control id={id} value={value} maxLength={limit} onChange={(event: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => onChange(event.target.value)} />
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">{t("characters", { count: value.length, max: limit })}</span>
        <Button variant="outline" size="sm" disabled={regenerate.isPending} onClick={run}>
          {regenerate.isPending ? <Loader2 size={14} aria-hidden className="animate-spin" /> : <Sparkles size={14} aria-hidden />}
          {t("regenerate")}
        </Button>
      </div>
    </div>
  );
}

/**
 * Paso 3: textos, llamada a la acción y URL de una variante.
 * @param props Marca, variante activa y receptor de la variante editada.
 */
export function CopyStep({
  brandId,
  creatives,
  index,
  onSelect,
  onChange,
}: {
  brandId: string;
  creatives: AdCopy[];
  index: number;
  onSelect: (index: number) => void;
  onChange: (copy: AdCopy) => void;
}) {
  const t = useTranslations("ads.wizard.copy");
  const tPreview = useTranslations("ads.wizard.preview");
  const copy = creatives[index];
  if (!copy) return null;
  const urlInvalid = copy.url !== "" && !/^https:\/\/[^\s]+\.[^\s]+/.test(copy.url);
  return (
    <div className="flex flex-col gap-3">
      <div role="tablist" aria-label={t("variants")} className="flex gap-1 rounded-pill bg-muted p-1">
        {creatives.map((creative, position) => {
          const done = Boolean(creative.primaryText && creative.headline && creative.url);
          return (
            <button
              key={creative.assetId}
              type="button"
              role="tab"
              aria-selected={position === index}
              onClick={() => onSelect(position)}
              className={cn(
                "flex flex-1 cursor-pointer items-center justify-center gap-1 rounded-pill py-1 text-sm",
                position === index ? "bg-card font-semibold shadow-sm" : "text-muted-foreground",
              )}
            >
              #{position + 1}
              {done ? <Check size={12} aria-hidden className="text-success" /> : null}
            </button>
          );
        })}
      </div>
      <CopyField brandId={brandId} field="primaryText" value={copy.primaryText} limit={AD_PRIMARY_TEXT_MAX} onChange={(primaryText) => onChange({ ...copy, primaryText })} />
      <CopyField brandId={brandId} field="headline" value={copy.headline} limit={AD_HEADLINE_MAX} onChange={(headline) => onChange({ ...copy, headline })} />
      <label className="flex flex-col gap-1.5 rounded-card bg-muted/60 p-3 text-sm font-semibold">
        {t("callToAction")}
        <select
          value={copy.callToAction}
          onChange={(event) => onChange({ ...copy, callToAction: event.target.value as AdCopy["callToAction"] })}
          className="h-11 rounded-xl border border-border bg-card px-3 font-normal"
        >
          {AD_CALLS_TO_ACTION.map((value) => (
            <option key={value} value={value}>
              {tPreview(`cta.${value}`)}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1.5 rounded-card bg-muted/60 p-3 text-sm font-semibold">
        {t("url")}
        <Input
          type="url"
          inputMode="url"
          value={copy.url}
          placeholder="https://"
          aria-invalid={urlInvalid}
          onChange={(event) => onChange({ ...copy, url: event.target.value.trim() })}
        />
        {urlInvalid ? <span className="text-xs font-normal text-destructive">{t("urlInvalid")}</span> : null}
      </label>
    </div>
  );
}

/**
 * Fila del resumen de lanzamiento.
 * @param props Etiqueta y valor.
 */
function ReviewRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-border py-3 text-sm last:border-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-semibold">{children}</span>
    </div>
  );
}

/**
 * Paso 4: resumen, avisos (UE/EEE, facturación) y problemas que impiden lanzar.
 * @param props Estado, cuenta, campañas, problemas y acción de revalidar facturación.
 */
export function ReviewStep({
  state,
  account,
  campaigns,
  problems,
  rechecking,
  onRecheck,
}: {
  state: AdDraftState;
  account: AdAccountView;
  campaigns: AdCampaignView[];
  problems: AdLaunchProblem[];
  rechecking: boolean;
  onRecheck: () => void;
}) {
  const t = useTranslations("ads.wizard.review");
  const locale = useLocale();
  const existing = campaigns.find((campaign) => campaign.id === state.existingCampaignId);
  return (
    <div className="flex flex-col gap-3">
      <p className="flex gap-2 rounded-card bg-primary/5 p-3 text-sm">
        <Lightbulb size={16} aria-hidden className="mt-0.5 shrink-0 text-primary" />
        {t("tip")}
      </p>
      <div className="rounded-card border border-border px-3">
        <ReviewRow label={t("structure")}>{state.structure === "existing" ? (existing?.name ?? "—") : t("newCampaign", { count: state.creatives.length })}</ReviewRow>
        <ReviewRow label={t("location")}>{state.countries.map((code) => countryName(code, locale)).join(", ") || "—"}</ReviewRow>
        <ReviewRow label={t("budget")}>{state.dailyBudget ? formatMoney(state.dailyBudget * 100, account.currency, locale) : "—"}</ReviewRow>
        <ReviewRow label={t("optimization")}>{t(`optimizations.${state.optimization}`)}</ReviewRow>
      </div>
      <p className="flex gap-2 text-xs text-muted-foreground">
        <Info size={14} aria-hidden className="mt-0.5 shrink-0" />
        {t("euNotice")}
      </p>
      {!account.billingVerified ? (
        <div role="alert" className="flex items-start justify-between gap-3 rounded-card bg-amber-500/10 p-3 text-sm">
          <span className="flex gap-2">
            <AlertTriangle size={16} aria-hidden className="mt-0.5 shrink-0 text-amber-700" />
            {t("billing")}
          </span>
          <Button variant="outline" size="sm" disabled={rechecking} onClick={onRecheck}>
            <RefreshCw size={14} aria-hidden className={cn(rechecking && "animate-spin")} />
            {t("recheck")}
          </Button>
        </div>
      ) : null}
      {problems.filter((problem) => problem !== "billing").length > 0 ? (
        <ul role="alert" className="flex flex-col gap-1 rounded-card bg-destructive/5 p-3 text-sm text-destructive">
          {problems
            .filter((problem) => problem !== "billing")
            .map((problem) => (
              <li key={problem}>{t(`problems.${problem}`, { min: formatMoney(account.minimumDailyBudget * 100, account.currency, locale) })}</li>
            ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * Paso 5: presupuesto diario, optimización y países.
 * @param props Estado, cuenta, refresco de la cuenta y receptor de cambios.
 */
export function AdjustStep({
  state,
  account,
  refreshing,
  onRefresh,
  onChange,
}: {
  state: AdDraftState;
  account: AdAccountView;
  refreshing: boolean;
  onRefresh: () => void;
  onChange: Patch;
}) {
  const t = useTranslations("ads.wizard.adjust");
  const tReview = useTranslations("ads.wizard.review");
  const locale = useLocale();
  const budget = state.dailyBudget ?? account.minimumDailyBudget;
  const setBudget = (value: number) => onChange({ dailyBudget: Math.min(1_000_000, Math.max(1, Math.round(value))) });
  const toggleCountry = (code: string) =>
    onChange({ countries: state.countries.includes(code) ? state.countries.filter((value) => value !== code) : [...state.countries, code] });
  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-2 rounded-card bg-muted/60 p-3">
        <label htmlFor="ad-budget" className="text-sm font-semibold">
          {t("budget", { currency: account.currency })}
        </label>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="icon" aria-label={t("decrease")} onClick={() => setBudget(budget - 1)}>
            <Minus size={16} aria-hidden />
          </Button>
          <Input id="ad-budget" type="number" min={1} inputMode="numeric" value={budget} onChange={(event) => setBudget(Number(event.target.value) || 1)} className="text-center tabular-nums" />
          <Button variant="outline" size="icon" aria-label={t("increase")} onClick={() => setBudget(budget + 1)}>
            <Plus size={16} aria-hidden />
          </Button>
        </div>
        <span className={cn("text-xs", budget < account.minimumDailyBudget ? "text-destructive" : "text-muted-foreground")}>
          {t("minimum", { amount: formatMoney(account.minimumDailyBudget * 100, account.currency, locale) })}
        </span>
      </section>
      <section className="flex flex-col gap-2 rounded-card bg-muted/60 p-3">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="ad-optimization" className="text-sm font-semibold">
            {t("optimization")}
          </label>
          <Button variant="ghost" size="sm" disabled={refreshing} onClick={onRefresh}>
            <RefreshCw size={14} aria-hidden className={cn(refreshing && "animate-spin")} />
            {t("refresh")}
          </Button>
        </div>
        {!account.pixelId ? <p className="text-xs text-muted-foreground">{t("noPixel")}</p> : null}
        <select
          id="ad-optimization"
          value={state.optimization}
          onChange={(event) => onChange({ optimization: event.target.value as AdDraftState["optimization"] })}
          className="h-11 rounded-xl border border-border bg-card px-3 text-sm"
        >
          {AD_OPTIMIZATIONS.map((value) => (
            <option key={value} value={value} disabled={value !== "link_clicks" && !account.pixelId}>
              {tReview(`optimizations.${value}`)}
            </option>
          ))}
        </select>
      </section>
      <fieldset className="flex flex-col gap-2 rounded-card bg-muted/60 p-3">
        <legend className="float-left mb-1 text-sm font-semibold">{t("locations")}</legend>
        <ul className="grid max-h-56 grid-cols-2 gap-1 overflow-y-auto">
          {AD_COUNTRY_CHOICES.filter((code) => !isEuCountry(code)).map((code) => (
            <li key={code}>
              <label className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-sm hover:bg-card">
                <input type="checkbox" checked={state.countries.includes(code)} onChange={() => toggleCountry(code)} className="accent-primary" />
                {countryName(code, locale)}
              </label>
            </li>
          ))}
        </ul>
        <span className="text-xs text-muted-foreground">{t("euExcluded")}</span>
      </fieldset>
    </div>
  );
}
