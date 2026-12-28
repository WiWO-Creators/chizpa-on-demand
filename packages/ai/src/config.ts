/**
 * Ruteo de modelos por capacidad. Se configura con variables de entorno:
 * `AI_PROVIDER=fake` fuerza el modo de prueba; `AGENT_MODEL`, `AGENT_FALLBACK_MODEL`,
 * `TEXT_MODEL` e `IMAGE_MODEL` usan el formato `proveedor:modelo` (por ejemplo
 * `xai:grok-4.7`); los proveedores válidos están en `providers.ts`. `AGENT_MODELS`
 * (lista separada por comas, en orden de preferencia) tiene prioridad sobre
 * `AGENT_MODEL` y `AGENT_FALLBACK_MODEL`.
 * `IMAGE_MODEL=lab:<modelo>` genera las imágenes con WiwoLab (`LAB_API_URL`, `LAB_API_KEY`, ver `lab.ts`);
 * desactivado por defecto y solo para imágenes.
 * El video va por fal: `FAL_KEY` (sin ella, texto/imagen a video usa Gemini Omni con
 * `GOOGLE_GENERATIVE_AI_API_KEY` o `GEMINI_API_KEY` y `VIDEO_GOOGLE_MODEL`) y los ids de modelo `VIDEO_MODEL`,
 * `VIDEO_IMAGE_MODEL` y `VIDEO_TRANSLATE_MODEL`; `VIDEO_POLL_MS` y
 * `VIDEO_TIMEOUT_MS` acotan la espera; `FFMPEG_PATH`/`FFPROBE_PATH` ubican ffmpeg.
 */
import { isProvider, PROVIDERS, type Provider, supportsImages, supportsLanguage } from "./providers";

export interface ModelRoute {
  provider: Provider;
  model: string;
}

/** Video en fal (cola asíncrona): un modelo por modo de entrada. */
export interface VideoConfig {
  falKey: string | null;
  /** Clave de Google (Veo vía Gemini API); se usa en texto/imagen a video si no hay `falKey`. */
  googleKey: string | null;
  /** Modelo de video de Gemini, p. ej. `gemini-omni-1.2-flash`. */
  googleModel: string;
  textModel: string;
  imageModel: string;
  /** Imagen inicial y final (transición entre dos escenas). */
  framesModel: string;
  /** Subtítulos automáticos sobre un video existente. */
  captionsModel: string;
  /** Traducción con doblaje y lip sync de un video existente. */
  translateModel: string;
  /** AI UGC: persona hablando a cámara con audio (texto, o con la imagen del producto). */
  ugcModel: string;
  ugcImageModel: string;
  /** Intervalo entre consultas de estado a la cola de fal. */
  pollMs: number;
  /** Tope total de espera por un video. */
  timeoutMs: number;
  ffmpegPath: string;
  ffprobePath: string;
}

/**
 * Lee un entero positivo de una variable de entorno.
 * @param value Texto de la variable.
 * @param fallback Valor si falta o es inválido.
 */
function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export interface AiConfig {
  fake: boolean;
  /** Modelos del agente en orden de preferencia; el primero es el principal. */
  agentChain: ModelRoute[];
  text: ModelRoute;
  image: ModelRoute;
  video: VideoConfig;
}

/**
 * Ids por defecto: siempre los más recientes con buena relación costo/eficacia, verificados en la
 * documentación oficial de cada proveedor (ver `docs/plataforma/07-generacion-colas.md`, 2026-11-26).
 * Agente, texto e imagen comparten proveedor (`xai`): basta `XAI_API_KEY` para arrancar; el respaldo
 * se omite si falta su clave.
 */
const DEFAULTS = {
  agent: "xai:grok-4.7",
  agentFallback: "openai:gpt-6.2-sol",
  text: "xai:grok-4.3",
  image: "xai:grok-imagine-image-2.0",
  videoText: "fal-ai/kling-video/v2.1/master/text-to-video",
  videoImage: "fal-ai/kling-video/v2.1/standard/image-to-video",
  videoFrames: "fal-ai/kling-video/v2.1/pro/image-to-video",
  videoCaptions: "fal-ai/workflow-utilities/auto-subtitle",
  videoTranslate: "fal-ai/heygen/v2/translate/precision",
  videoUgc: "fal-ai/veo3.1/fast",
  videoUgcImage: "fal-ai/veo3.1/fast/image-to-video",
} as const;

/**
 * Interpreta `proveedor:modelo`.
 * @param value Texto de la variable.
 * @throws Error si el proveedor no es soportado.
 */
export function parseRoute(value: string): ModelRoute {
  const [provider = "", ...rest] = value.trim().split(":");
  const model = rest.join(":").trim();
  if (!isProvider(provider) || !model) throw new Error(`Ruta de modelo inválida: "${value}" (use proveedor:modelo con proveedor ${PROVIDERS.join(", ")})`);
  return { provider, model };
}

/**
 * Interpreta una lista `proveedor:modelo,proveedor:modelo` en orden de preferencia.
 * @param value Texto de `AGENT_MODELS`.
 * @throws Error si la lista queda vacía, una ruta es inválida o hay rutas repetidas.
 */
export function parseRouteList(value: string): ModelRoute[] {
  const items = value.split(",").map((item) => item.trim()).filter(Boolean);
  if (items.length === 0) throw new Error("AGENT_MODELS no tiene rutas");
  const seen = new Set<string>();
  return items.map((item) => {
    const route = parseRoute(item);
    const key = `${route.provider}:${route.model}`;
    if (seen.has(key)) throw new Error(`Ruta repetida en AGENT_MODELS: ${key}`);
    seen.add(key);
    return route;
  });
}

/**
 * Cadena de modelos del agente: `AGENT_MODELS` si existe; si no, `AGENT_MODEL` y `AGENT_FALLBACK_MODEL`.
 * @param env Variables de entorno.
 */
function agentChain(env: Record<string, string | undefined>): ModelRoute[] {
  if (env.AGENT_MODELS?.trim()) return parseRouteList(env.AGENT_MODELS).map((route) => languageRoute(route, "AGENT_MODELS"));
  return [languageRoute(parseRoute(env.AGENT_MODEL ?? DEFAULTS.agent), "AGENT_MODEL"), languageRoute(parseRoute(env.AGENT_FALLBACK_MODEL ?? DEFAULTS.agentFallback), "AGENT_FALLBACK_MODEL")];
}

/**
 * Ruta de texto validada: su proveedor debe generar texto (Lab solo genera imágenes).
 * @param route Ruta ya interpretada.
 * @param name Variable de origen, para el mensaje.
 * @throws Error si el proveedor no genera texto.
 */
function languageRoute(route: ModelRoute, name: string): ModelRoute {
  if (!supportsLanguage(route.provider)) throw new Error(`${name}: el proveedor "${route.provider}" no genera texto`);
  return route;
}

/**
 * Ruta de imagen validada: su proveedor debe generar imágenes.
 * @param value Texto de `IMAGE_MODEL`.
 * @throws Error si la ruta es inválida o el proveedor no genera imágenes.
 */
function imageRoute(value: string): ModelRoute {
  const route = parseRoute(value);
  if (!supportsImages(route.provider)) throw new Error(`IMAGE_MODEL: el proveedor "${route.provider}" no genera imágenes`);
  return route;
}

/**
 * Lee la configuración de IA del entorno.
 * @param env Variables (por defecto `process.env`).
 */
export function aiConfig(env: Record<string, string | undefined> = process.env): AiConfig {
  return {
    fake: env.AI_PROVIDER === "fake",
    agentChain: agentChain(env),
    text: languageRoute(parseRoute(env.TEXT_MODEL ?? DEFAULTS.text), "TEXT_MODEL"),
    image: imageRoute(env.IMAGE_MODEL ?? DEFAULTS.image),
    video: {
      falKey: env.FAL_KEY || null,
      googleKey: env.GOOGLE_GENERATIVE_AI_API_KEY || env.GEMINI_API_KEY || null,
      googleModel: env.VIDEO_GOOGLE_MODEL ?? "gemini-omni-1.2-flash",
      textModel: env.VIDEO_MODEL ?? DEFAULTS.videoText,
      imageModel: env.VIDEO_IMAGE_MODEL ?? DEFAULTS.videoImage,
      framesModel: env.VIDEO_FRAMES_MODEL ?? DEFAULTS.videoFrames,
      captionsModel: env.VIDEO_CAPTIONS_MODEL ?? DEFAULTS.videoCaptions,
      translateModel: env.VIDEO_TRANSLATE_MODEL ?? DEFAULTS.videoTranslate,
      ugcModel: env.VIDEO_UGC_MODEL ?? DEFAULTS.videoUgc,
      ugcImageModel: env.VIDEO_UGC_IMAGE_MODEL ?? DEFAULTS.videoUgcImage,
      pollMs: positiveInt(env.VIDEO_POLL_MS, 3000),
      timeoutMs: positiveInt(env.VIDEO_TIMEOUT_MS, 15 * 60_000),
      ffmpegPath: env.FFMPEG_PATH || "ffmpeg",
      ffprobePath: env.FFPROBE_PATH || "ffprobe",
    },
  };
}
