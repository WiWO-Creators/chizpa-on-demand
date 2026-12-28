"use client";
import type { AdvertiserInput } from "@chizpa/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { agentFetch } from "@/lib/agent/client";
import { apiFetch } from "@/lib/api-client";
import type { CompetitorAdView, CompetitorView } from "@/lib/competitors";

/** Cada cuánto se revisa si terminó la lectura de anuncios. */
const SCRAPE_POLL_MS = 4_000;

const competitorsKey = (brandId: string) => ["competitors", brandId] as const;
const adsKey = (brandId: string, competitorId: string | null) =>
  ["competitor-ads", brandId, competitorId] as const;

/**
 * Competidores seguidos; se refresca solo mientras alguno se está leyendo.
 * @param brandId Marca.
 */
export function useCompetitors(brandId: string) {
  return useQuery({
    queryKey: competitorsKey(brandId),
    queryFn: () =>
      apiFetch<{ competitors: CompetitorView[] }>(
        `/api/brands/${brandId}/competitors`,
      ).then((body) => body.competitors),
    refetchInterval: (query) =>
      query.state.data?.some((row) => row.adsScrapeStatus === "running")
        ? SCRAPE_POLL_MS
        : false,
  });
}

/**
 * Anuncios de la competencia para la galería.
 * @param brandId Marca.
 * @param competitorId Filtro (`null` = todos).
 * @param scraping Si hay lecturas en curso (vuelve a pedir hasta que terminen).
 */
export function useCompetitorAds(
  brandId: string,
  competitorId: string | null,
  scraping: boolean,
) {
  const query = competitorId
    ? `?competitorId=${encodeURIComponent(competitorId)}`
    : "";
  return useQuery({
    queryKey: adsKey(brandId, competitorId),
    queryFn: () =>
      apiFetch<{ ads: CompetitorAdView[] }>(
        `/api/brands/${brandId}/competitor-ads${query}`,
      ).then((body) => body.ads),
    refetchInterval: scraping ? SCRAPE_POLL_MS : false,
  });
}

/**
 * Busca anunciantes en la biblioteca de anuncios (vía el agente).
 * @param brandId Marca.
 * @param term Búsqueda ya estabilizada; con menos de 2 caracteres no busca.
 */
export function useAdvertiserSearch(brandId: string, term: string) {
  const q = term.trim();
  return useQuery({
    queryKey: ["advertiser-search", brandId, q],
    queryFn: () =>
      agentFetch<{ advertisers: AdvertiserInput[] }>(
        brandId,
        `/v1/brands/${brandId}/competitors/search?q=${encodeURIComponent(q)}`,
      ).then((body) => body.advertisers),
    enabled: q.length >= 2,
    staleTime: 60_000,
  });
}

/**
 * Guardar, quitar y releer competidores; cada cambio refresca la lista y la galería.
 * @param brandId Marca.
 */
export function useCompetitorActions(brandId: string) {
  const client = useQueryClient();
  const refresh = () => {
    void client.invalidateQueries({ queryKey: competitorsKey(brandId) });
    void client.invalidateQueries({ queryKey: ["competitor-ads", brandId] });
  };
  const save = useMutation({
    mutationFn: (advertisers: AdvertiserInput[]) =>
      agentFetch<{ competitors: { id: string }[] }>(
        brandId,
        `/v1/brands/${brandId}/competitors/advertisers`,
        { method: "POST", body: JSON.stringify({ advertisers }) },
      ),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/api/brands/${brandId}/competitors/${id}`, {
        method: "DELETE",
      }),
    onSuccess: refresh,
  });
  const retry = useMutation({
    mutationFn: (id: string) =>
      agentFetch(brandId, `/v1/brands/${brandId}/competitors/${id}/refresh`, {
        method: "POST",
      }),
    onSuccess: refresh,
  });
  return { save, remove, retry };
}

/**
 * Copia el visual de un anuncio a la Library para adjuntarlo al chat.
 * @param brandId Marca.
 */
export function useCloneAd(brandId: string) {
  return useMutation({
    mutationFn: (adId: string) =>
      apiFetch<{ assetId: string; competitorName: string }>(
        `/api/brands/${brandId}/competitor-ads/${adId}/clone`,
        { method: "POST" },
      ),
  });
}
