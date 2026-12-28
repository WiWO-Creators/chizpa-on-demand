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

/** Bytes iniciales que bastan para reconocer la firma de cualquier tipo admitido. */
export const FILE_SIGNATURE_BYTES = 12;

/** Átomos con los que puede empezar un .mov antiguo sin `ftyp`. */
const QUICKTIME_ATOMS = ["moov", "mdat", "wide", "free", "skip"];

/**
 * Texto ASCII de un tramo de bytes.
 * @param bytes Contenido.
 * @param start Inicio.
 * @param end Fin (exclusivo).
 */
function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, end));
}

/**
 * Comprueba que el contenido real coincide con el MIME declarado (magic bytes),
 * porque el `Content-Type` del PUT lo elige el cliente.
 * @param mime Tipo declarado (uno de `UPLOAD_TYPES`).
 * @param bytes Primeros bytes del archivo (al menos `FILE_SIGNATURE_BYTES`).
 * @returns `true` si la firma corresponde al tipo.
 */
export function matchesFileSignature(mime: string, bytes: Uint8Array): boolean {
  if (bytes.length < FILE_SIGNATURE_BYTES) return false;
  switch (mime) {
    case "image/png":
      return [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => bytes[index] === byte);
    case "image/jpeg":
      return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case "image/webp":
      return ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP";
    case "video/mp4":
      return ascii(bytes, 4, 8) === "ftyp";
    case "video/quicktime":
      return ["ftyp", ...QUICKTIME_ATOMS].includes(ascii(bytes, 4, 8));
    default:
      return false;
  }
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
