"use client";
import type {
  AdAccountOption,
  AdAccountView,
  AdCampaignView,
  AdDraftView,
  AdsRange,
  AdsStatsView,
  AdsStatusView,
  SaveAdDraftInput,
} from "@chizpa/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { agentFetch } from "@/lib/agent/client";
import { apiFetch } from "@/lib/api-client";

/** Cada cuánto se consulta un borrador mientras se lanza. */
const LAUNCH_POLL_MS = 1_500;

export const adsKey = (brandId: string) => ["ads", brandId] as const;

/**
 * Conexión de Meta Ads y cuenta publicitaria elegida.
 * @param brandId Marca.
 */
export function useAdsStatus(brandId: string) {
  return useQuery({
    queryKey: [...adsKey(brandId), "status"],
    queryFn: () => apiFetch<AdsStatusView>(`/api/brands/${brandId}/ads`),
  });
}

/**
 * Cuentas publicitarias de la conexión (y la elegida, refrescada).
 * @param brandId Marca.
 * @param enabled Solo con Meta Ads conectado.
 */
export function useAdAccountOptions(brandId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...adsKey(brandId), "ad-accounts"],
    queryFn: () => apiFetch<{ accounts: AdAccountOption[]; adAccount: AdAccountView | null }>(`/api/brands/${brandId}/ads/ad-accounts`),
    enabled,
  });
}

/**
 * Campañas con métricas del rango.
 * @param brandId Marca.
 * @param range Días inclusivos.
 */
export function useCampaigns(brandId: string, range: AdsRange) {
  return useQuery({
    queryKey: [...adsKey(brandId), "campaigns", range.from, range.to],
    queryFn: () => apiFetch<{ campaigns: AdCampaignView[]; currency: string | null }>(`/api/brands/${brandId}/ads/campaigns?${new URLSearchParams(range)}`),
  });
}

/**
 * Totales y gasto diario del rango.
 * @param brandId Marca.
 * @param range Días inclusivos.
 */
export function useAdsStats(brandId: string, range: AdsRange) {
  return useQuery({
    queryKey: [...adsKey(brandId), "stats", range.from, range.to],
    queryFn: () => apiFetch<AdsStatsView | null>(`/api/brands/${brandId}/ads/stats?${new URLSearchParams(range)}`),
  });
}

/**
 * Acciones sobre la conexión, la cuenta y las campañas; todas refrescan Ads.
 * @param brandId Marca.
 */
export function useAdsActions(brandId: string) {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: adsKey(brandId) });
  const connect = useMutation({
    mutationFn: () => apiFetch<{ url: string }>(`/api/brands/${brandId}/integrations/ads`, { method: "POST" }),
    onSuccess: ({ url }) => window.location.assign(url),
  });
  const disconnect = useMutation({
    mutationFn: () => apiFetch<{ ok: true }>(`/api/brands/${brandId}/ads`, { method: "DELETE" }),
    onSettled: refresh,
  });
  const selectAccount = useMutation({
    mutationFn: (adAccountId: string) => apiFetch<{ adAccount: AdAccountView }>(`/api/brands/${brandId}/ads/ad-account`, { method: "PUT", json: { adAccountId } }),
    onSettled: refresh,
  });
  const setCampaignStatus = useMutation({
    mutationFn: ({ campaignId, status }: { campaignId: string; status: "active" | "paused" }) =>
      apiFetch(`/api/brands/${brandId}/ads/campaigns/${campaignId}`, { method: "PATCH", json: { status } }),
    onSettled: refresh,
  });
  const sync = useMutation({
    mutationFn: () => agentFetch(brandId, `/v1/brands/${brandId}/ads/sync`, { method: "POST" }),
    onSettled: refresh,
  });
  return { connect, disconnect, selectAccount, setCampaignStatus, sync };
}

/**
 * Borrador del asistente; se consulta seguido mientras se lanza.
 * @param brandId Marca.
 * @param draftId Borrador abierto (o `null`).
 */
export function useAdDraft(brandId: string, draftId: string | null) {
  return useQuery({
    queryKey: [...adsKey(brandId), "draft", draftId],
    queryFn: () => apiFetch<{ draft: AdDraftView }>(`/api/brands/${brandId}/ads/drafts/${draftId}`),
    enabled: Boolean(draftId),
    refetchInterval: (query) => (query.state.data?.draft.status === "launching" ? LAUNCH_POLL_MS : false),
  });
}

/**
 * Acciones del asistente de campaña.
 * @param brandId Marca.
 */
export function useAdDraftActions(brandId: string) {
  const client = useQueryClient();
  const store = (draft: AdDraftView) => client.setQueryData([...adsKey(brandId), "draft", draft.id], { draft });
  const create = useMutation({
    mutationFn: () => apiFetch<{ draft: AdDraftView }>(`/api/brands/${brandId}/ads/drafts`, { method: "POST", json: {} }),
    onSuccess: ({ draft }) => store(draft),
  });
  const save = useMutation({
    mutationFn: ({ draftId, input }: { draftId: string; input: SaveAdDraftInput }) =>
      apiFetch<{ draft: AdDraftView }>(`/api/brands/${brandId}/ads/drafts/${draftId}`, { method: "PUT", json: input }),
    onSuccess: ({ draft }) => store(draft),
  });
  const discard = useMutation({
    mutationFn: (draftId: string) => apiFetch(`/api/brands/${brandId}/ads/drafts/${draftId}`, { method: "DELETE" }),
  });
  const launch = useMutation({
    mutationFn: (draftId: string) =>
      agentFetch<{ draft: AdDraftView }>(brandId, `/v1/brands/${brandId}/ads/drafts/${draftId}/launch`, { method: "POST" }),
    onSuccess: ({ draft }) => store(draft),
  });
  const regenerate = useMutation({
    mutationFn: (input: { field: "primaryText" | "headline"; current: string; seed: number }) =>
      agentFetch<{ text: string }>(brandId, `/v1/brands/${brandId}/ads/copy`, { method: "POST", body: JSON.stringify(input) }),
  });
  return { create, save, discard, launch, regenerate };
}
