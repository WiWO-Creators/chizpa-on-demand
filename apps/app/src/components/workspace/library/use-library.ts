"use client";
import type { BulkAction } from "@chizpa/shared";
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { agentFetch } from "@/lib/agent/client";
import { apiFetch } from "@/lib/api-client";
import type { AssetView } from "@/lib/assets";
import {
  EXPORT_POLL_MS,
  EXPORT_TIMEOUT_MS,
  type LibraryTab,
  libraryQuery,
} from "@/lib/library-tabs";

type AssetPage = { assets: AssetView[]; nextCursor: string | null };
type ExportStatus = {
  status: "running" | "ready" | "failed";
  downloadUrl: string | null;
};

export const libraryKey = (brandId: string) => ["library", brandId] as const;

/**
 * Páginas de assets de una pestaña con scroll infinito.
 * @param brandId Marca.
 * @param tab Pestaña activa.
 */
export function useLibraryAssets(brandId: string, tab: LibraryTab) {
  return useInfiniteQuery({
    queryKey: [...libraryKey(brandId), tab],
    queryFn: ({ pageParam }) =>
      apiFetch<AssetPage>(
        `/api/brands/${brandId}/assets?${libraryQuery(tab, pageParam)}`,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
  });
}

/**
 * Sube un archivo: pide la URL firmada, lo envía al bucket y confirma.
 * @param brandId Marca.
 * @param file Archivo elegido por el usuario.
 * @throws ApiError si el servidor rechaza el archivo; Error si falla el envío.
 */
export async function uploadFile(
  brandId: string,
  file: File,
): Promise<AssetView> {
  const { uploadId, uploadUrl } = await apiFetch<{
    uploadId: string;
    uploadUrl: string;
  }>(`/api/brands/${brandId}/uploads`, {
    method: "POST",
    json: { fileName: file.name, mime: file.type, size: file.size },
  });
  const sent = await fetch(uploadUrl, {
    method: "PUT",
    body: file,
    headers: { "Content-Type": file.type },
  });
  if (!sent.ok) throw new Error(`upload ${sent.status}`);
  const { asset } = await apiFetch<{ asset: AssetView }>(
    `/api/uploads/${uploadId}/complete`,
    { method: "POST" },
  );
  return asset;
}

/**
 * Pide un ZIP al agente y espera a que el worker lo termine.
 * @param brandId Marca.
 * @param assetIds Assets a incluir.
 * @returns URL firmada de descarga.
 * @throws Error si el export falla o supera el tiempo máximo.
 */
async function exportZip(brandId: string, assetIds: string[]): Promise<string> {
  const { exportId } = await agentFetch<{ exportId: string }>(
    brandId,
    `/v1/brands/${brandId}/exports`,
    {
      method: "POST",
      body: JSON.stringify({ assetIds }),
    },
  );
  const deadline = Date.now() + EXPORT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, EXPORT_POLL_MS));
    const result = await agentFetch<ExportStatus>(
      brandId,
      `/v1/exports/${exportId}`,
    );
    if (result.status === "ready" && result.downloadUrl)
      return result.downloadUrl;
    if (result.status === "failed") throw new Error("export failed");
  }
  throw new Error("export timeout");
}

/**
 * Acciones de la Library; cada una refresca todas las pestañas al terminar.
 * @param brandId Marca.
 */
export function useLibraryActions(brandId: string) {
  const queryClient = useQueryClient();
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: libraryKey(brandId) }),
      queryClient.invalidateQueries({ queryKey: ["asset-detail"] }),
    ]);

  const bulk = useMutation({
    mutationFn: ({ ids, action }: { ids: string[]; action: BulkAction }) =>
      apiFetch<{ affected: number }>(`/api/brands/${brandId}/assets/bulk`, {
        method: "POST",
        json: { ids, action },
      }),
    onSuccess: refresh,
  });
  const emptyTrash = useMutation({
    mutationFn: () =>
      apiFetch<{ deleted: number }>(`/api/brands/${brandId}/trash/empty`, {
        method: "POST",
      }),
    onSuccess: refresh,
  });
  const upload = useMutation({
    mutationFn: (files: File[]) =>
      Promise.all(files.map((file) => uploadFile(brandId, file))),
    onSettled: refresh,
  });
  const download = useMutation({
    mutationFn: (ids: string[]) => exportZip(brandId, ids),
    onSuccess: (url) => window.location.assign(url),
  });
  return { bulk, emptyTrash, upload, download };
}
