/**
 * Configuración del asistente «Crear contenido»: opciones del menú, formatos y
 * armado del pedido que se envía al chat. Sin dependencias de React.
 */

/** Evento de `window` que abre el asistente desde cualquier parte del workspace. */
export const CREATE_CONTENT_EVENT = "chizpa:create-content";

export const CONTENT_TABS = ["all", "image", "video", "blog", "email"] as const;
export type ContentTab = (typeof CONTENT_TABS)[number];

/** Tipo que entiende el endpoint de ideas del agente. */
export type IdeaKind = "image" | "video" | "email" | "blog";

export interface ContentOption {
  id: "image" | "video" | "variations" | "blog" | "email";
  tab: Exclude<ContentTab, "all">;
  kind: IdeaKind;
  /** Pide imágenes de referencia; `min` > 0 las hace obligatorias. */
  references: { min: number } | null;
  /** Permite elegir formato y cantidad. */
  format: boolean;
  /** Aún no disponible: se muestra deshabilitada. */
  soon?: boolean;
}

export const CONTENT_OPTIONS: readonly ContentOption[] = [
  {
    id: "image",
    tab: "image",
    kind: "image",
    references: { min: 0 },
    format: true,
  },
  {
    id: "video",
    tab: "video",
    kind: "video",
    references: null,
    format: false,
    soon: true,
  },
  {
    id: "variations",
    tab: "image",
    kind: "image",
    references: { min: 1 },
    format: true,
  },
  { id: "blog", tab: "blog", kind: "blog", references: null, format: false },
  { id: "email", tab: "email", kind: "email", references: null, format: false },
];

export const ASPECT_RATIO_OPTIONS = [
  { id: "square", ratio: "1:1" },
  { id: "feed", ratio: "4:5" },
  { id: "story", ratio: "9:16" },
  { id: "landscape", ratio: "16:9" },
] as const;
export type AspectRatioOption = (typeof ASPECT_RATIO_OPTIONS)[number];

export const MAX_IMAGES = 4;
export const MAX_REFERENCES = 4;
export const MAX_BRIEF_CHARS = 1_000;

export interface CreateContentSelection {
  option: ContentOption;
  references: string[];
  ratio: AspectRatioOption;
  count: number;
  brief: string;
}

/**
 * Clave de traducción y valores del mensaje que pide el contenido al agente.
 * Los ids de referencia van literales para que la herramienta los reciba.
 * @param selection Elecciones del asistente.
 * @returns Clave bajo `createContent.request` y sus valores.
 * @throws Error si el brief está vacío.
 */
export function createRequest(selection: CreateContentSelection): {
  key: string;
  values: Record<string, string | number>;
} {
  const brief = selection.brief.trim().slice(0, MAX_BRIEF_CHARS);
  if (!brief) throw new Error("El brief no puede estar vacío.");
  if (!selection.option.format)
    return { key: selection.option.id, values: { brief } };
  return {
    key: selection.references.length > 0 ? "imageWithReferences" : "image",
    values: {
      brief,
      count: selection.count,
      ratio: selection.ratio.ratio,
      references: selection.references.join(", "),
    },
  };
}
