"use client";
import type { ProductInput } from "@chizpa/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { agentFetch } from "@/lib/agent/client";
import { apiFetch } from "@/lib/api-client";
import type { ProductView } from "@/lib/products";
import { brandDnaKey } from "./use-brand-dna";

export type { ProductView };
export const productsKey = (brandId: string) => ["products", brandId] as const;

/** Borrador que devuelve la importación por URL (imágenes ya en el bucket). */
export type ImportedProduct = Omit<ProductView, "id">;

/**
 * Productos y servicios de la marca.
 * @param brandId Marca.
 */
export function useProducts(brandId: string) {
  return useQuery({
    queryKey: productsKey(brandId),
    queryFn: () =>
      apiFetch<{ products: ProductView[] }>(
        `/api/brands/${brandId}/products`,
      ).then((body) => body.products),
  });
}

/**
 * Altas, ediciones, bajas e importación de productos. Las escrituras
 * refrescan la lista y el Brand DNA (el score cuenta productos).
 * @param brandId Marca.
 */
export function useProductMutations(brandId: string) {
  const queryClient = useQueryClient();
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: productsKey(brandId) }),
      queryClient.invalidateQueries({ queryKey: brandDnaKey(brandId) }),
    ]);
  const base = `/api/brands/${brandId}/products`;

  return {
    save: useMutation({
      mutationFn: ({ id, input }: { id?: string; input: ProductInput }) =>
        id
          ? apiFetch<ProductView>(`${base}/${id}`, {
              method: "PATCH",
              json: input,
            })
          : apiFetch<ProductView>(base, { method: "POST", json: input }),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (id: string) =>
        apiFetch(`${base}/${id}`, { method: "DELETE" }),
      onSuccess: refresh,
    }),
    importFromUrl: useMutation({
      mutationFn: (url: string) =>
        agentFetch<{ product: ImportedProduct }>(
          brandId,
          `/v1/brands/${brandId}/products/import`,
          { method: "POST", body: JSON.stringify({ url }) },
        ).then((body) => body.product),
    }),
  };
}
