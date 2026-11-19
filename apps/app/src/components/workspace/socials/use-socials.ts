"use client";
import type {
  SocialDestination,
  SocialDestinationKind,
  SocialPlatform,
  SocialPostAction,
  UpdateSocialPostInput,
} from "@chizpa/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api-client";
import { type CalendarMonth, gridRange } from "@/lib/social-calendar";
import type { SocialAccountView, SocialPostView } from "@/lib/social";

export type { SocialAccountView, SocialPostView };

const postsKey = (brandId: string) => ["social-posts", brandId] as const;
const accountsKey = (brandId: string) => ["social-accounts", brandId] as const;

/**
 * Posts de la grilla del mes en la zona de la marca.
 * @param brandId Marca.
 * @param month Mes visible.
 * @param timeZone Zona de la marca.
 */
export function useSocialPosts(
  brandId: string,
  month: CalendarMonth,
  timeZone: string,
) {
  const range = gridRange(month, timeZone);
  return useQuery({
    queryKey: [...postsKey(brandId), range.from],
    queryFn: () =>
      apiFetch<{ posts: SocialPostView[] }>(
        `/api/brands/${brandId}/social/posts?${new URLSearchParams(range).toString()}`,
      ).then((data) => data.posts),
    placeholderData: (previous) => previous,
  });
}

/**
 * Detalle de un post (por ejemplo abierto desde el chat fuera del mes visible).
 * @param brandId Marca.
 * @param postId Post, o `null` si el panel está cerrado.
 * @param initial Versión ya cargada en la grilla, si existe.
 */
export function useSocialPost(
  brandId: string,
  postId: string | null,
  initial: SocialPostView | undefined,
) {
  return useQuery({
    queryKey: [...postsKey(brandId), "post", postId],
    queryFn: () =>
      apiFetch<{ post: SocialPostView }>(
        `/api/brands/${brandId}/social/posts/${postId}`,
      ).then((data) => data.post),
    enabled: postId !== null,
    initialData: initial,
    retry: false,
  });
}

/**
 * Acciones sobre un post. Cada una refresca el calendario al terminar.
 * @param brandId Marca.
 */
export function usePostActions(brandId: string) {
  const client = useQueryClient();
  const base = `/api/brands/${brandId}/social/posts`;
  const refresh = () =>
    client.invalidateQueries({ queryKey: postsKey(brandId) });
  const update = useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateSocialPostInput }) =>
      apiFetch<{ post: SocialPostView }>(`${base}/${id}`, {
        method: "PATCH",
        json: input,
      }).then((data) => data.post),
    onSuccess: refresh,
  });
  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: SocialPostAction }) =>
      apiFetch<{ post: SocialPostView }>(`${base}/${id}/actions`, {
        method: "POST",
        json: { action },
      }).then((data) => data.post),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ ok: true }>(`${base}/${id}`, { method: "DELETE" }),
    onSuccess: refresh,
  });
  return { update, act, remove };
}

/**
 * Cuentas sociales conectadas a la marca.
 * @param brandId Marca.
 */
export function useSocialAccounts(brandId: string) {
  return useQuery({
    queryKey: accountsKey(brandId),
    queryFn: () =>
      apiFetch<{ accounts: SocialAccountView[] }>(
        `/api/brands/${brandId}/integrations`,
      ).then((data) => data.accounts),
  });
}

/**
 * Conectar (redirige al OAuth) y desconectar cuentas.
 * @param brandId Marca.
 */
export function useAccountActions(brandId: string) {
  const client = useQueryClient();
  const connect = useMutation({
    mutationFn: (platform: SocialPlatform) =>
      apiFetch<{ url: string }>(`/api/brands/${brandId}/integrations/social`, {
        method: "POST",
        json: { platform },
      }),
    onSuccess: ({ url }) => window.location.assign(url),
  });
  const disconnect = useMutation({
    mutationFn: (accountId: string) =>
      apiFetch<{ ok: true }>(
        `/api/brands/${brandId}/integrations/${accountId}`,
        { method: "DELETE" },
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: accountsKey(brandId) });
      void client.invalidateQueries({ queryKey: postsKey(brandId) });
    },
  });
  return { connect, disconnect };
}

/** Destinos de una cuenta tal como los devuelve la API. */
export interface DestinationList {
  kind: SocialDestinationKind;
  options: SocialDestination[];
  selectedId: string | null;
}

/**
 * Páginas, organizaciones o tableros de una cuenta; solo consulta con cuenta.
 * @param brandId Marca.
 * @param accountId Cuenta abierta en el selector, o `null`.
 */
export function useDestinations(brandId: string, accountId: string | null) {
  return useQuery({
    queryKey: ["social-destinations", brandId, accountId],
    queryFn: () =>
      apiFetch<DestinationList>(
        `/api/brands/${brandId}/integrations/${accountId}/destination`,
      ),
    enabled: accountId !== null,
  });
}

/**
 * Elige el destino de una cuenta y refresca la lista de cuentas.
 * @param brandId Marca.
 */
export function useChooseDestination(brandId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { accountId: string; destinationId: string | null }) =>
      apiFetch<{ account: SocialAccountView }>(
        `/api/brands/${brandId}/integrations/${input.accountId}/destination`,
        { method: "PUT", json: { destinationId: input.destinationId } },
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: accountsKey(brandId) });
      void client.invalidateQueries({
        queryKey: ["social-destinations", brandId],
      });
    },
  });
}
