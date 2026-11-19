"use client";
import {
  brandImageRejection,
  type BrandColorsInput,
  type BrandDnaInput,
  type BrandFontsInput,
  type BrandImageMime,
  type BrandImagePurpose,
  type UpdateBrandInput,
} from "@chizpa/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, ApiError } from "@/lib/api-client";
import type { BrandDnaView } from "@/lib/brand-dna";
import { RESEARCH_POLL_MS } from "@/lib/onboarding";

export type { BrandDnaView };
export const brandDnaKey = (brandId: string) => ["brand-dna", brandId] as const;

/**
 * Brand DNA de la marca. Mientras el research corre, consulta cada pocos
 * segundos para mostrar el resultado apenas llegue.
 * @param brandId Marca.
 * @param initial Datos ya cargados en el servidor.
 */
export function useBrandDna(brandId: string, initial?: BrandDnaView) {
  return useQuery({
    queryKey: brandDnaKey(brandId),
    queryFn: () => apiFetch<BrandDnaView>(`/api/brands/${brandId}/dna`),
    initialData: initial,
    refetchInterval: (query) =>
      query.state.data?.brand.researchStatus === "running"
        ? RESEARCH_POLL_MS
        : false,
  });
}

/**
 * Sube una imagen de marca: registra la subida, la envía al bucket y devuelve
 * el id para confirmarla al guardar.
 * @param brandId Marca.
 * @param file Archivo elegido.
 * @param purpose Logo o producto.
 * @throws ApiError VALIDATION si el archivo no es apto; Error si falla el envío.
 */
export async function uploadBrandImage(
  brandId: string,
  file: File,
  purpose: BrandImagePurpose,
): Promise<string> {
  const reason = brandImageRejection(purpose, file.type, file.size);
  if (reason) throw new ApiError("VALIDATION", reason, 422);
  const { uploadId, uploadUrl } = await apiFetch<{
    uploadId: string;
    uploadUrl: string;
  }>(`/api/brands/${brandId}/images`, {
    method: "POST",
    json: {
      purpose,
      fileName: file.name.slice(0, 200),
      mime: file.type as BrandImageMime,
      size: file.size,
    },
  });
  const sent = await fetch(uploadUrl, {
    method: "PUT",
    body: file,
    headers: { "Content-Type": file.type },
  });
  if (!sent.ok) throw new Error("upload");
  return uploadId;
}

/**
 * Escritura que, al terminar, refresca el Brand DNA (score incluido).
 * @param brandId Marca.
 * @param fn Llamada a la API.
 */
function useDnaWrite<T>(brandId: string, fn: (input: T) => Promise<unknown>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: brandDnaKey(brandId) }),
  });
}

/**
 * Escrituras del Brand DNA.
 * @param brandId Marca.
 */
export function useBrandDnaMutations(brandId: string) {
  const base = `/api/brands/${brandId}`;
  return {
    saveBrand: useDnaWrite(brandId, (input: UpdateBrandInput) =>
      apiFetch(base, { method: "PATCH", json: input }),
    ),
    saveDna: useDnaWrite(brandId, (input: BrandDnaInput) =>
      apiFetch(`${base}/dna`, { method: "PUT", json: input }),
    ),
    saveColors: useDnaWrite(brandId, (input: BrandColorsInput) =>
      apiFetch(`${base}/colors`, { method: "PUT", json: input }),
    ),
    saveFonts: useDnaWrite(brandId, (input: BrandFontsInput) =>
      apiFetch(`${base}/fonts`, { method: "PUT", json: input }),
    ),
    setLogo: useDnaWrite(brandId, async (file: File) => {
      const uploadId = await uploadBrandImage(brandId, file, "logo");
      return apiFetch(`${base}/logo`, { method: "PUT", json: { uploadId } });
    }),
    removeLogo: useDnaWrite(brandId, () =>
      apiFetch(`${base}/logo`, { method: "DELETE" }),
    ),
  };
}
