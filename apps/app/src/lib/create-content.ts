/**
 * Configuración del asistente «Crear contenido»: catálogo de métodos, pasos de
 * cada uno, validación y armado del pedido que se envía al chat. Sin
 * dependencias de React.
 */
import {
  UGC_ACTORS,
  UGC_DURATIONS,
  UGC_SCRIPT_MAX_CHARS,
  type UgcActorId,
} from "@chizpa/shared";

/** Evento de `window` que abre el asistente desde cualquier parte del workspace. */
export const CREATE_CONTENT_EVENT = "chizpa:create-content";

export const CONTENT_TABS = ["all", "image", "video", "blog", "email"] as const;
export type ContentTab = (typeof CONTENT_TABS)[number];

/** Tipo que entiende el endpoint de ideas del agente. */
export type IdeaKind = "image" | "video" | "email" | "blog";
/** Tipo de asset que se elige como origen (traducir, variar, editar). */
export type SourceType = IdeaKind;

export type WizardStep =
  | "references"
  | "source"
  | "url"
  | "actor"
  | "format"
  | "videoFormat"
  | "language"
  | "brief";

export type RequestKey =
  | "image"
  | "urlToImage"
  | "carousel"
  | "variations"
  | "productShowcase"
  | "angles"
  | "cloneImage"
  | "conceptImage"
  | "editImage"
  | "translate"
  | "video"
  | "imageToVideo"
  | "ugc"
  | "urlToVideo"
  | "email"
  | "urlToEmail"
  | "emailVariations"
  | "blog"
  | "urlToBlog"
  | "blogVariations"
  | "customVersions"
  | "firstLastFrame"
  | "conceptVideo"
  | "scriptsVideo"
  | "videoVariations"
  | "cloneVideo"
  | "addCaptions"
  | "cloneEmail"
  | "blogFromPost";

export const ASPECT_RATIO_OPTIONS = [
  { id: "square", ratio: "1:1" },
  { id: "feed", ratio: "4:5" },
  { id: "story", ratio: "9:16" },
  { id: "landscape", ratio: "16:9" },
] as const;
export type AspectRatioOption = (typeof ASPECT_RATIO_OPTIONS)[number];
export type AspectRatioId = AspectRatioOption["id"];

export interface ContentOption {
  id: string;
  tab: Exclude<ContentTab, "all">;
  /** Tipo de ideas del paso de brief. */
  kind: IdeaKind;
  steps: readonly WizardStep[];
  request: RequestKey;
  /** Referencias: mínimo y máximo a elegir. */
  references?: { min: number; max: number };
  /** Tipo del asset de origen del paso `source`. */
  source?: SourceType;
  /** Formatos y cantidades del paso `format` o `videoFormat`. */
  ratios?: readonly AspectRatioId[];
  counts?: readonly number[];
  durations?: readonly number[];
  /** El brief puede quedar vacío. */
  briefOptional?: boolean;
  briefMax?: number;
}

export const MAX_IMAGES = 4;
export const MAX_REFERENCES = 4;
export const MAX_BRIEF_CHARS = 1_000;
export const MAX_URL_CHARS = 2_048;

const ALL_RATIOS: readonly AspectRatioId[] = ASPECT_RATIO_OPTIONS.map(
  (option) => option.id,
);
const IMAGE_COUNTS = [1, 2, 3, 4] as const;
const CAROUSEL_SLIDES = [2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
const VIDEO_RATIOS: readonly AspectRatioId[] = ["story", "landscape", "square"];
const VIDEO_DURATIONS = [5, 10] as const;
const ONE_IMAGE = { min: 1, max: 1 } as const;

/** Formato de imagen: proporción y cantidad. */
const imageFormat = { ratios: ALL_RATIOS, counts: IMAGE_COUNTS } as const;
/** Formato de video: proporción y duración. */
const videoFormat = {
  ratios: VIDEO_RATIOS,
  durations: VIDEO_DURATIONS,
} as const;

/** AI UGC: actor, formato, producto opcional y guion. */
const ugcFlow = {
  tab: "video",
  kind: "video",
  steps: ["actor", "videoFormat", "references", "brief"],
  request: "ugc",
  references: { min: 0, max: 1 },
  ratios: ["story", "landscape"],
  durations: UGC_DURATIONS,
  briefMax: UGC_SCRIPT_MAX_CHARS,
} as const satisfies Omit<ContentOption, "id">;

/** Imagen a video: una imagen, formato y brief opcional. */
const imageToVideoFlow = {
  tab: "video",
  kind: "video",
  steps: ["references", "videoFormat", "brief"],
  request: "imageToVideo",
  references: ONE_IMAGE,
  briefOptional: true,
  ...videoFormat,
} as const satisfies Omit<ContentOption, "id">;

export const CONTENT_OPTIONS: readonly ContentOption[] = [
  {
    id: "createImage",
    tab: "image",
    kind: "image",
    steps: ["references", "format", "brief"],
    request: "image",
    references: { min: 0, max: MAX_REFERENCES },
    ...imageFormat,
  },
  {
    id: "createVideo",
    tab: "video",
    kind: "video",
    steps: ["videoFormat", "brief"],
    request: "video",
    ...videoFormat,
  },
  { id: "aiUgc", ...ugcFlow },
  {
    id: "createBlog",
    tab: "blog",
    kind: "blog",
    steps: ["brief"],
    request: "blog",
  },
  {
    id: "createEmail",
    tab: "email",
    kind: "email",
    steps: ["brief"],
    request: "email",
  },
  {
    id: "urlToImage",
    tab: "image",
    kind: "image",
    steps: ["url", "format", "brief"],
    request: "urlToImage",
    briefOptional: true,
    ...imageFormat,
  },
  {
    id: "carousel",
    tab: "image",
    kind: "image",
    steps: ["references", "format", "brief"],
    request: "carousel",
    references: { min: 0, max: MAX_REFERENCES },
    ratios: ["square", "feed"],
    counts: CAROUSEL_SLIDES,
  },
  {
    id: "imageVariations",
    tab: "image",
    kind: "image",
    steps: ["references", "format", "brief"],
    request: "variations",
    references: { min: 1, max: MAX_REFERENCES },
    briefOptional: true,
    ...imageFormat,
  },
  {
    id: "productShowcase",
    tab: "image",
    kind: "image",
    steps: ["references", "format", "brief"],
    request: "productShowcase",
    references: { min: 1, max: MAX_REFERENCES },
    briefOptional: true,
    ...imageFormat,
  },
  {
    id: "angles",
    tab: "image",
    kind: "image",
    steps: ["references", "format"],
    request: "angles",
    references: ONE_IMAGE,
    ...imageFormat,
  },
  {
    id: "cloneImage",
    tab: "image",
    kind: "image",
    steps: ["references", "brief"],
    request: "cloneImage",
    references: ONE_IMAGE,
  },
  {
    id: "conceptImage",
    tab: "image",
    kind: "image",
    steps: ["format", "brief"],
    request: "conceptImage",
    ...imageFormat,
  },
  {
    id: "editImage",
    tab: "image",
    kind: "image",
    steps: ["references", "brief"],
    request: "editImage",
    references: ONE_IMAGE,
  },
  {
    id: "translateImage",
    tab: "image",
    kind: "image",
    steps: ["source", "language"],
    request: "translate",
    source: "image",
  },
  { id: "imageToVideo", ...imageToVideoFlow },
  {
    id: "urlToVideo",
    tab: "video",
    kind: "video",
    steps: ["url", "videoFormat", "brief"],
    request: "urlToVideo",
    briefOptional: true,
    ...videoFormat,
  },
  {
    id: "translateVideo",
    tab: "video",
    kind: "video",
    steps: ["source", "language"],
    request: "translate",
    source: "video",
  },
  {
    id: "urlToEmail",
    tab: "email",
    kind: "email",
    steps: ["url", "brief"],
    request: "urlToEmail",
    briefOptional: true,
  },
  {
    id: "emailVariations",
    tab: "email",
    kind: "email",
    steps: ["source", "brief"],
    request: "emailVariations",
    source: "email",
    briefOptional: true,
  },
  {
    id: "translateEmail",
    tab: "email",
    kind: "email",
    steps: ["source", "language"],
    request: "translate",
    source: "email",
  },
  {
    id: "urlToBlog",
    tab: "blog",
    kind: "blog",
    steps: ["url", "brief"],
    request: "urlToBlog",
    briefOptional: true,
  },
  {
    id: "blogVariations",
    tab: "blog",
    kind: "blog",
    steps: ["source", "brief"],
    request: "blogVariations",
    source: "blog",
    briefOptional: true,
  },
  {
    id: "translateBlog",
    tab: "blog",
    kind: "blog",
    steps: ["source", "language"],
    request: "translate",
    source: "blog",
  },
  {
    id: "customVersions",
    tab: "image",
    kind: "image",
    steps: ["references", "format", "brief"],
    request: "customVersions",
    references: ONE_IMAGE,
    ...imageFormat,
  },
  {
    id: "cloneVideo",
    tab: "video",
    kind: "video",
    steps: ["source", "videoFormat", "brief"],
    request: "cloneVideo",
    source: "video",
    briefOptional: true,
    ...videoFormat,
  },
  {
    id: "videoVariations",
    tab: "video",
    kind: "video",
    steps: ["source", "videoFormat", "brief"],
    request: "videoVariations",
    source: "video",
    briefOptional: true,
    ...videoFormat,
  },
  {
    id: "firstLastFrame",
    tab: "video",
    kind: "video",
    steps: ["references", "videoFormat", "brief"],
    request: "firstLastFrame",
    references: { min: 2, max: 2 },
    briefOptional: true,
    ...videoFormat,
  },
  { id: "videoStudio", ...imageToVideoFlow },
  {
    id: "scriptsVideo",
    tab: "video",
    kind: "video",
    steps: ["videoFormat", "brief"],
    request: "scriptsVideo",
    ...videoFormat,
  },
  {
    id: "conceptVideo",
    tab: "video",
    kind: "video",
    steps: ["videoFormat", "brief"],
    request: "conceptVideo",
    ...videoFormat,
  },
  {
    id: "addCaptions",
    tab: "video",
    kind: "video",
    steps: ["source", "language"],
    request: "addCaptions",
    source: "video",
  },
  { id: "talkingCharacters", ...ugcFlow },
  { id: "animateActor", ...ugcFlow },
  { id: "createCharacter", ...ugcFlow },
  {
    id: "cloneEmail",
    tab: "email",
    kind: "email",
    steps: ["url", "brief"],
    request: "cloneEmail",
    briefOptional: true,
  },
  {
    id: "blogFromPost",
    tab: "blog",
    kind: "blog",
    steps: ["url", "brief"],
    request: "blogFromPost",
    briefOptional: true,
  },
];

export const TRANSLATE_LANGUAGES = [
  "es",
  "en",
  "pt",
  "fr",
  "de",
  "it",
  "ja",
  "ko",
] as const;
export type TranslateLanguage = (typeof TRANSLATE_LANGUAGES)[number];

/** Elecciones acumuladas del asistente. */
export interface WizardState {
  /** Ids de assets o URLs https de imágenes de producto externas. */
  references: string[];
  source: string | null;
  url: string;
  actorId: UgcActorId;
  language: TranslateLanguage | null;
  ratio: AspectRatioId;
  count: number;
  duration: number;
  brief: string;
}

/**
 * Estado inicial del asistente para un método.
 * @param option Método elegido (o `null` en el menú).
 */
export function initialState(option: ContentOption | null): WizardState {
  return {
    references: [],
    source: null,
    url: "",
    actorId: UGC_ACTORS[0].id,
    language: null,
    ratio: option?.ratios?.[0] ?? "square",
    count: option?.counts?.[0] ?? 1,
    duration: option?.durations?.at(-1) ?? VIDEO_DURATIONS[0],
    brief: "",
  };
}

/**
 * Indica si un texto es una URL http(s) válida.
 * @param value Texto ingresado.
 */
export function isHttpUrl(value: string): boolean {
  const text = value.trim();
  if (!text || text.length > MAX_URL_CHARS) return false;
  try {
    const { protocol } = new URL(text);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

/** Límite de caracteres del brief para un método. */
export function briefLimit(option: ContentOption): number {
  return option.briefMax ?? MAX_BRIEF_CHARS;
}

/**
 * Indica si el paso actual está completo y se puede avanzar.
 * @param option Método elegido.
 * @param step Paso actual.
 * @param state Elecciones del asistente.
 */
export function stepComplete(
  option: ContentOption,
  step: WizardStep,
  state: WizardState,
): boolean {
  switch (step) {
    case "references":
      return state.references.length >= (option.references?.min ?? 0);
    case "source":
      return state.source !== null;
    case "url":
      return isHttpUrl(state.url);
    case "language":
      return state.language !== null;
    case "brief":
      return option.briefOptional === true || state.brief.trim().length > 0;
    default:
      return true;
  }
}

/** Valor que el mensaje ICU trata como «sin dato». */
const NONE = "none";

/** Lista separada por comas, o `none` si está vacía. */
function listOrNone(items: string[]): string {
  return items.length > 0 ? items.join(", ") : NONE;
}

/** Proporción legible de un id de formato. */
function ratioOf(id: AspectRatioId): string {
  return ASPECT_RATIO_OPTIONS.find((option) => option.id === id)!.ratio;
}

/**
 * Clave de traducción y valores del mensaje que pide el contenido al agente.
 * Los ids y URLs van literales para que las herramientas los reciban; los
 * datos vacíos van como `none` y el mensaje ICU los omite.
 * @param option Método elegido.
 * @param state Elecciones del asistente.
 * @returns Clave bajo `createContent.request` y sus valores.
 * @throws Error si falta un paso obligatorio.
 */
export function createRequest(
  option: ContentOption,
  state: WizardState,
): { key: RequestKey; values: Record<string, string | number> } {
  const missing = option.steps.find(
    (step) => !stepComplete(option, step, state),
  );
  if (missing) throw new Error(`Falta completar el paso ${missing}.`);
  const brief = state.brief.trim().slice(0, briefLimit(option));
  const assetIds = state.references.filter((ref) => !isHttpUrl(ref));
  const imageUrls = state.references.filter(isHttpUrl);
  return {
    key: option.request,
    values: {
      brief: brief || NONE,
      count: state.count,
      ratio: ratioOf(state.ratio),
      duration: state.duration,
      references: listOrNone(assetIds),
      imageUrls: listOrNone(imageUrls),
      source: state.source ?? NONE,
      url: state.url.trim(),
      language: state.language ?? NONE,
      actor: state.actorId,
    },
  };
}
