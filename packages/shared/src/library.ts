/** Reglas de la Library compartidas por la app, el worker y la UI. */
import { z } from "zod";

/** Días que un asset pasa en la papelera antes de la purga automática. */
export const TRASH_RETENTION_DAYS = 30;
/** Máximo de assets por acción masiva o ZIP. */
export const BULK_MAX_ASSETS = 100;
/** Largo máximo de las instrucciones para revisar un asset (Holo: 4000). */
export const REVISION_PROMPT_MAX_CHARS = 4_000;

/** Tipos de archivo aceptados en subidas a la Library, con su tamaño máximo. */
export const UPLOAD_TYPES = {
  "image/png": {
    extension: "png",
    assetType: "image",
    maxBytes: 25 * 1024 * 1024,
  },
  "image/jpeg": {
    extension: "jpg",
    assetType: "image",
    maxBytes: 25 * 1024 * 1024,
  },
  "image/webp": {
    extension: "webp",
    assetType: "image",
    maxBytes: 25 * 1024 * 1024,
  },
  "video/mp4": {
    extension: "mp4",
    assetType: "video",
    maxBytes: 250 * 1024 * 1024,
  },
  "video/quicktime": {
    extension: "mov",
    assetType: "video",
    maxBytes: 250 * 1024 * 1024,
  },
} as const;
export type UploadMime = keyof typeof UPLOAD_TYPES;
export const UPLOAD_MIMES = Object.keys(UPLOAD_TYPES) as UploadMime[];

export const uploadRequestSchema = z
  .object({
    fileName: z.string().trim().min(1).max(200),
    mime: z.enum(UPLOAD_MIMES as [UploadMime, ...UploadMime[]]),
    size: z.number().int().positive(),
  })
  .refine((value) => value.size <= UPLOAD_TYPES[value.mime].maxBytes, {
    message: "El archivo supera el tamaño máximo.",
    path: ["size"],
  });
export type UploadRequest = z.infer<typeof uploadRequestSchema>;

/**
 * Motivo por el que un archivo no se puede subir, o `null` si es válido.
 * Permite rechazarlo en el navegador antes de pedir la URL firmada.
 * @param mime Tipo informado por el navegador.
 * @param size Tamaño en bytes.
 */
export function uploadRejection(
  mime: string,
  size: number,
): "type" | "size" | null {
  if (!(mime in UPLOAD_TYPES)) return "type";
  return size > UPLOAD_TYPES[mime as UploadMime].maxBytes ? "size" : null;
}

export const BULK_ACTIONS = [
  "delete",
  "restore",
  "favourite",
  "unfavourite",
] as const;
export type BulkAction = (typeof BULK_ACTIONS)[number];

export const bulkAssetsSchema = z.object({
  ids: z.array(z.uuid()).min(1).max(BULK_MAX_ASSETS),
  action: z.enum(BULK_ACTIONS),
});
