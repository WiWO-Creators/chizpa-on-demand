"use client";
import type { SeoArticleAction, SeoConnectionInput } from "@chizpa/shared";
import type { PublicSeoConnection } from "@chizpa/publishing";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api-client";
import { type CalendarMonth, gridRange } from "@/lib/social-calendar";
import type { SeoArticleView } from "@/lib/seo";

export type { PublicSeoConnection, SeoArticleView };

const articlesKey = (brandId: string) => ["seo-articles", brandId] as const;
const connectionKey = (brandId: string) => ["seo-connection", brandId] as const;

/** Cada cuánto refrescar mientras el worker tiene un artículo en curso. */
const IN_FLIGHT_POLL_MS = 5_000;

/**
 * Indica si el worker está por publicar o publicando el artículo.
 * @param article Artículo.
 */
const inFlight = (article: SeoArticleView) =>
  article.status === "publishing" ||
  (article.status === "scheduled" &&
    article.scheduledAt !== null &&
    Date.parse(article.scheduledAt) <= Date.now());

/**
 * Intervalo de refresco: solo mientras haya artículos en curso.
 * @param articles Artículos cargados.
 */
const pollWhileInFlight = (articles: SeoArticleView[] | undefined) =>
  articles?.some(inFlight) ? IN_FLIGHT_POLL_MS : false;

/**
 * Artículos de la grilla del mes en la zona de la marca.
 * @param brandId Marca.
 * @param month Mes visible.
 * @param timeZone Zona de la marca.
 */
export function useSeoArticles(
  brandId: string,
  month: CalendarMonth,
  timeZone: string,
) {
  const range = gridRange(month, timeZone);
  return useQuery({
    queryKey: [...articlesKey(brandId), range.from],
    queryFn: () =>
      apiFetch<{ articles: SeoArticleView[] }>(
        `/api/brands/${brandId}/seo/articles?${new URLSearchParams(range).toString()}`,
      ).then((data) => data.articles),
    placeholderData: (previous) => previous,
    refetchInterval: (query) => pollWhileInFlight(query.state.data),
  });
}

/**
 * Detalle de un artículo (por ejemplo abierto fuera del mes visible).
 * @param brandId Marca.
 * @param articleId Artículo, o `null` si el panel está cerrado.
 * @param initial Versión ya cargada en la grilla, si existe.
 */
export function useSeoArticle(
  brandId: string,
  articleId: string | null,
  initial: SeoArticleView | undefined,
) {
  return useQuery({
    queryKey: [...articlesKey(brandId), "article", articleId],
    queryFn: () =>
      apiFetch<{ article: SeoArticleView }>(
        `/api/brands/${brandId}/seo/articles/${articleId}`,
      ).then((data) => data.article),
    enabled: articleId !== null,
    initialData: initial,
    retry: false,
    refetchInterval: (query) =>
      pollWhileInFlight(query.state.data ? [query.state.data] : undefined),
  });
}

/**
 * Acciones sobre un artículo. Cada una refresca el calendario al terminar.
 * @param brandId Marca.
 */
export function useArticleActions(brandId: string) {
  const client = useQueryClient();
  const base = `/api/brands/${brandId}/seo/articles`;
  const refresh = () =>
    client.invalidateQueries({ queryKey: articlesKey(brandId) });
  const reschedule = useMutation({
    mutationFn: ({ id, scheduledAt }: { id: string; scheduledAt: string }) =>
      apiFetch<{ article: SeoArticleView }>(`${base}/${id}`, {
        method: "PATCH",
        json: { scheduledAt },
      }).then((data) => data.article),
    onSuccess: refresh,
  });
  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: SeoArticleAction }) =>
      apiFetch<{ article: SeoArticleView }>(`${base}/${id}/actions`, {
        method: "POST",
        json: { action },
      }).then((data) => data.article),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ ok: true }>(`${base}/${id}`, { method: "DELETE" }),
    onSuccess: refresh,
  });
  return { reschedule, act, remove };
}

/**
 * Conexión del blog de la marca.
 * @param brandId Marca.
 */
export function useSeoConnection(brandId: string) {
  return useQuery({
    queryKey: connectionKey(brandId),
    queryFn: () =>
      apiFetch<{ connection: PublicSeoConnection | null }>(
        `/api/brands/${brandId}/integrations/seo`,
      ).then((data) => data.connection),
  });
}

/**
 * Conectar (verifica credenciales) y desconectar el blog.
 * @param brandId Marca.
 */
export function useSeoConnectionActions(brandId: string) {
  const client = useQueryClient();
  const base = `/api/brands/${brandId}/integrations/seo`;
  const refresh = () => {
    void client.invalidateQueries({ queryKey: connectionKey(brandId) });
    void client.invalidateQueries({ queryKey: articlesKey(brandId) });
  };
  const connect = useMutation({
    mutationFn: (input: SeoConnectionInput) =>
      apiFetch<{
        connection: PublicSeoConnection;
        webhookSecret: string | null;
      }>(base, { method: "PUT", json: input }),
    onSuccess: refresh,
  });
  const disconnect = useMutation({
    mutationFn: () => apiFetch<{ ok: true }>(base, { method: "DELETE" }),
    onSuccess: refresh,
  });
  return { connect, disconnect };
}
