"use client";
import type {
  SeoArticleAction,
  SeoAutomationsInput,
  SeoConnectionInput,
  SeoPlanInput,
  SiteOAuthStart,
  UpdateSeoArticleInput,
} from "@chizpa/shared";
import type { PublicSeoConnection } from "@chizpa/publishing";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { agentFetch } from "@/lib/agent/client";
import { apiFetch } from "@/lib/api-client";
import { type CalendarMonth, gridRange } from "@/lib/social-calendar";
import type { SeoArticleView } from "@/lib/seo";

export type { PublicSeoConnection, SeoArticleView };

const articlesKey = (brandId: string) => ["seo-articles", brandId] as const;
const connectionKey = (brandId: string) => ["seo-connection", brandId] as const;
const planKey = (brandId: string) => ["seo-plan", brandId] as const;

/** Cada cuánto refrescar mientras el worker tiene un artículo en curso. */
const IN_FLIGHT_POLL_MS = 5_000;

/**
 * Indica si el worker está por publicar o publicando el artículo.
 * @param article Artículo.
 */
const inFlight = (article: SeoArticleView) =>
  article.status === "writing" ||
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
  const update = useMutation({
    mutationFn: ({ id, ...input }: { id: string } & UpdateSeoArticleInput) =>
      apiFetch<{ article: SeoArticleView }>(`${base}/${id}`, {
        method: "PATCH",
        json: input,
      }).then((data) => data.article),
    onSuccess: refresh,
  });
  const act = useMutation({
    mutationFn: ({
      id,
      action,
      liveUrl,
    }: {
      id: string;
      action: SeoArticleAction;
      liveUrl?: string;
    }) =>
      apiFetch<{ article: SeoArticleView }>(`${base}/${id}/actions`, {
        method: "POST",
        json: { action, liveUrl },
      }).then((data) => data.article),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ ok: true }>(`${base}/${id}`, { method: "DELETE" }),
    onSuccess: refresh,
  });
  // La redacción la encola el agente: reserva los créditos del artículo.
  const write = useMutation({
    mutationFn: (id: string) =>
      agentFetch<{ status: "writing" }>(
        brandId,
        `/v1/brands/${brandId}/seo/articles/${id}/write`,
        { method: "POST" },
      ),
    onSettled: refresh,
  });
  return { update, act, remove, write };
}

/**
 * Plan del calendario de blog (`null` si la marca no lo configuró).
 * @param brandId Marca.
 */
export function useSeoPlan(brandId: string) {
  return useQuery({
    queryKey: planKey(brandId),
    queryFn: () =>
      apiFetch<{ plan: { postsPerWeek: number } | null }>(
        `/api/brands/${brandId}/seo/plan`,
      ).then((data) => data.plan),
  });
}

/**
 * Crea ideas con IA para las próximas dos semanas y guarda el ritmo semanal.
 * @param brandId Marca.
 */
export function useCreatePlan(brandId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: SeoPlanInput) =>
      agentFetch<{ postsPerWeek: number; created: number }>(
        brandId,
        `/v1/brands/${brandId}/seo/plan`,
        { method: "POST", body: JSON.stringify(input) },
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: planKey(brandId) });
      void client.invalidateQueries({ queryKey: articlesKey(brandId) });
    },
  });
}

const automationsKey = (brandId: string) =>
  ["seo-automations", brandId] as const;

/**
 * Automatizaciones del calendario (`null` sin calendario configurado).
 * @param brandId Marca.
 * @param enabled Solo se consulta con el diálogo abierto.
 */
export function useSeoAutomations(brandId: string, enabled: boolean) {
  return useQuery({
    queryKey: automationsKey(brandId),
    queryFn: () =>
      apiFetch<{ automations: SeoAutomationsInput | null }>(
        `/api/brands/${brandId}/seo/automations`,
      ).then((data) => data.automations),
    enabled,
  });
}

/**
 * Guarda las automatizaciones; al activar la aprobación programa los
 * borradores ya escritos, así que refresca también el calendario.
 * @param brandId Marca.
 */
export function useSaveSeoAutomations(brandId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: SeoAutomationsInput) =>
      apiFetch<{ automations: SeoAutomationsInput; scheduled: number }>(
        `/api/brands/${brandId}/seo/automations`,
        { method: "PUT", json: input },
      ),
    onSuccess: ({ automations }) => {
      client.setQueryData(automationsKey(brandId), automations);
      void client.invalidateQueries({ queryKey: planKey(brandId) });
      void client.invalidateQueries({ queryKey: articlesKey(brandId) });
    },
  });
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
  /** Inicia el OAuth y lleva al navegador a autorizar. */
  const authorize = useMutation({
    mutationFn: (input: SiteOAuthStart) =>
      apiFetch<{ url: string }>(`${base}/oauth`, {
        method: "POST",
        json: input,
      }),
    onSuccess: ({ url }) => window.location.assign(url),
  });
  return { connect, disconnect, authorize };
}

const blogsKey = (brandId: string) => ["seo-shopify-blogs", brandId] as const;

/**
 * Blogs de la tienda Shopify conectada.
 * @param brandId Marca.
 * @param enabled Solo se consulta con el selector abierto.
 */
export function useShopifyBlogs(brandId: string, enabled: boolean) {
  return useQuery({
    queryKey: blogsKey(brandId),
    queryFn: () =>
      apiFetch<{
        blogs: { id: string; title: string }[];
        selectedId: string | null;
      }>(`/api/brands/${brandId}/integrations/seo/blogs`),
    enabled,
  });
}

/**
 * Elige el blog de Shopify y refresca la conexión.
 * @param brandId Marca.
 */
export function useChooseShopifyBlog(brandId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (blogId: string) =>
      apiFetch<{ ok: true }>(`/api/brands/${brandId}/integrations/seo/blogs`, {
        method: "PUT",
        json: { blogId },
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: connectionKey(brandId) });
      void client.invalidateQueries({ queryKey: blogsKey(brandId) });
    },
  });
}
