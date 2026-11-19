"use client";
import { ArrowRight, Loader2, Plus, RotateCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { CompetitorAdView, CompetitorView } from "@/lib/competitors";
import { ClonePanel, CompetitorAdCard } from "./competitor-ad-card";
import { CompetitorsPanel } from "./competitors-panel";
import {
  useCompetitorActions,
  useCompetitorAds,
  useCompetitors,
} from "./use-competitors";

/** Tarjetas de muestra detrás del estado vacío. */
const MOCK_TILES = 6;

/**
 * Selector de competidor de la galería.
 * @param props Competidores, valor y receptor.
 */
function CompetitorFilter({
  competitors,
  value,
  onChange,
}: {
  competitors: CompetitorView[];
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  const t = useTranslations("competitors.ads");
  return (
    <select
      value={value ?? ""}
      onChange={(event) => onChange(event.target.value || null)}
      aria-label={t("filterLabel")}
      className="h-9 min-w-36 cursor-pointer rounded-pill border border-border bg-card px-3 text-sm font-semibold outline-none focus-visible:border-primary"
    >
      <option value="">{t("all")}</option>
      {competitors.map((competitor) => (
        <option key={competitor.id} value={competitor.id}>
          {competitor.name}
        </option>
      ))}
    </select>
  );
}

/**
 * Mensaje centrado sobre la galería, con una acción opcional.
 * @param props Título, texto y acción.
 */
function Overlay({
  title,
  body,
  children,
}: {
  title: string;
  body: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="relative">
      <div
        aria-hidden
        className="flex gap-4 overflow-hidden opacity-60 blur-[3px] select-none"
      >
        {Array.from({ length: MOCK_TILES }, (_, index) => (
          <div key={index} className="flex w-44 shrink-0 flex-col gap-2">
            <div className="h-7 w-28 rounded-pill bg-muted" />
            <div className="aspect-square rounded-xl bg-gradient-to-br from-muted to-border" />
            <div className="h-3 w-32 rounded-pill bg-muted" />
          </div>
        ))}
      </div>
      <div className="absolute inset-0 flex items-center justify-center p-4">
        <div
          role="status"
          className="flex max-w-md flex-col items-center gap-2 rounded-card border border-border bg-card p-6 text-center shadow-lg shadow-ink/5"
        >
          <p className="font-display text-xl font-semibold">{title}</p>
          <p className="text-sm text-muted-foreground">{body}</p>
          {children}
        </div>
      </div>
    </div>
  );
}

/**
 * Estado de la galería cuando no hay anuncios que mostrar.
 * @param props Marca, competidores en el filtro, error de carga y acciones.
 */
function EmptyGallery({
  brandId,
  scope,
  loadFailed,
  onRetryLoad,
  onManage,
}: {
  brandId: string;
  scope: CompetitorView[];
  loadFailed: boolean;
  onRetryLoad: () => void;
  onManage: () => void;
}) {
  const t = useTranslations("competitors.ads");
  const { retry } = useCompetitorActions(brandId);
  const running = scope.filter((row) => row.adsScrapeStatus === "running");
  const failed = scope.filter((row) => row.adsScrapeStatus === "failed");

  if (loadFailed) {
    return (
      <Overlay title={t("error.title")} body={t("error.body")}>
        <Button variant="outline" size="sm" onClick={onRetryLoad}>
          <RotateCw size={14} aria-hidden />
          {t("tryAgain")}
        </Button>
      </Overlay>
    );
  }
  if (running.length) {
    const body =
      running.length === 1
        ? t("pending.one", { name: running[0]!.name })
        : t("pending.many", { count: running.length });
    return (
      <Overlay title={t("finding")} body={body}>
        <Loader2 size={18} aria-hidden className="animate-spin text-primary" />
      </Overlay>
    );
  }
  if (failed.length && failed.length === scope.length) {
    return (
      <Overlay title={t("scrapeFailed.title")} body={t("scrapeFailed.body")}>
        <Button
          variant="outline"
          size="sm"
          disabled={retry.isPending}
          onClick={() => failed.forEach((row) => retry.mutate(row.id))}
        >
          <RotateCw size={14} aria-hidden />
          {t("tryAgain")}
        </Button>
      </Overlay>
    );
  }
  return (
    <Overlay title={t("noAds.title")} body={t("noAds.body")}>
      <Button variant="outline" size="sm" onClick={onManage}>
        {t("noAds.manage")}
      </Button>
    </Overlay>
  );
}

/**
 * Carrusel horizontal de anuncios con flecha para avanzar.
 * @param props Anuncios y apertura de uno.
 */
function Gallery({
  ads,
  onOpen,
}: {
  ads: CompetitorAdView[];
  onOpen: (ad: CompetitorAdView) => void;
}) {
  const t = useTranslations("competitors.ads");
  const track = useRef<HTMLDivElement>(null);
  return (
    <div className="relative">
      <div
        ref={track}
        className="flex snap-x gap-4 overflow-x-auto scroll-smooth pb-2 motion-reduce:scroll-auto"
      >
        {ads.map((ad) => (
          <CompetitorAdCard key={ad.id} ad={ad} onOpen={() => onOpen(ad)} />
        ))}
      </div>
      {ads.length > 3 ? (
        <Button
          variant="outline"
          size="icon"
          aria-label={t("next")}
          onClick={() =>
            track.current?.scrollBy({ left: track.current.clientWidth * 0.8 })
          }
          className="absolute top-1/3 right-0 shadow-md max-sm:hidden"
        >
          <ArrowRight size={16} aria-hidden />
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Vista Competidores: galería de anuncios activos de la competencia, filtro
 * por competidor, panel para buscarlos y clonado de un anuncio al chat.
 * @param props Marca.
 */
export function CompetitorsPage({ brandId }: { brandId: string }) {
  const t = useTranslations("competitors.ads");
  const competitors = useCompetitors(brandId);
  const [filter, setFilter] = useState<string | null>(null);
  const [managing, setManaging] = useState(false);
  const [opened, setOpened] = useState<CompetitorAdView | null>(null);
  const list = competitors.data ?? [];
  const activeFilter = list.some((row) => row.id === filter) ? filter : null;
  const scope = activeFilter
    ? list.filter((row) => row.id === activeFilter)
    : list;
  const scraping = scope.some((row) => row.adsScrapeStatus === "running");
  const ads = useCompetitorAds(brandId, activeFilter, scraping);
  const { refetch } = ads;
  const wasScraping = useRef(scraping);
  // Al terminar una lectura, trae los anuncios nuevos una última vez.
  useEffect(() => {
    if (wasScraping.current && !scraping) void refetch();
    wasScraping.current = scraping;
  }, [scraping, refetch]);

  return (
    <div className="flex w-full flex-col gap-5 p-4 sm:p-6">
      <section
        aria-labelledby="competitor-ads-title"
        className="flex flex-col gap-4 rounded-card border border-border bg-card p-4 sm:p-5"
      >
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1
            id="competitor-ads-title"
            className="font-display text-2xl font-semibold"
          >
            {t("title")}
          </h1>
          <div className="flex items-center gap-2">
            {list.length ? (
              <CompetitorFilter
                competitors={list}
                value={activeFilter}
                onChange={setFilter}
              />
            ) : null}
            <Button
              variant="outline"
              size="icon"
              aria-label={t("add")}
              onClick={() => setManaging(true)}
            >
              <Plus size={16} aria-hidden />
            </Button>
          </div>
        </header>
        {competitors.isPending || (list.length && ads.isPending) ? (
          <Loader2
            size={20}
            aria-label={t("loading")}
            className="mx-auto my-10 animate-spin text-muted-foreground"
          />
        ) : list.length === 0 ? (
          <Overlay title={t("empty.title")} body={t("empty.body")}>
            <Button
              variant="gradient"
              size="sm"
              onClick={() => setManaging(true)}
            >
              {t("empty.add")}
              <Plus size={14} aria-hidden />
            </Button>
          </Overlay>
        ) : ads.data?.length ? (
          <>
            {scraping ? (
              <p
                role="status"
                className="flex items-center gap-2 text-sm text-muted-foreground"
              >
                <Loader2 size={14} aria-hidden className="animate-spin" />
                {t("finding")}
              </p>
            ) : null}
            <Gallery ads={ads.data} onOpen={setOpened} />
          </>
        ) : (
          <EmptyGallery
            brandId={brandId}
            scope={scope}
            loadFailed={ads.isError}
            onRetryLoad={() => void ads.refetch()}
            onManage={() => setManaging(true)}
          />
        )}
      </section>
      <CompetitorsPanel
        brandId={brandId}
        competitors={list}
        open={managing}
        onOpenChange={setManaging}
      />
      <ClonePanel
        brandId={brandId}
        ad={opened}
        onClose={() => setOpened(null)}
      />
    </div>
  );
}
