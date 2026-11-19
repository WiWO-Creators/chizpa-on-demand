/**
 * Ruteo de modelos por capacidad. Se configura con variables de entorno:
 * `AI_PROVIDER=fake` fuerza el modo de prueba; `AGENT_MODEL`, `TEXT_MODEL` e
 * `IMAGE_MODEL` usan el formato `proveedor:modelo` (por ejemplo `xai:grok-4`).
 * El video va por fal: `FAL_KEY` y los ids de modelo `VIDEO_MODEL`,
 * `VIDEO_IMAGE_MODEL` y `VIDEO_TRANSLATE_MODEL`; `VIDEO_POLL_MS` y
 * `VIDEO_TIMEOUT_MS` acotan la espera; `FFMPEG_PATH`/`FFPROBE_PATH` ubican ffmpeg.
 */
export type Provider = "xai" | "openai";

export interface ModelRoute {
  provider: Provider;
  model: string;
}

/** Video en fal (cola asíncrona): un modelo por modo de entrada. */
export interface VideoConfig {
  falKey: string | null;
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
  agent: ModelRoute;
  agentFallback: ModelRoute;
  text: ModelRoute;
  image: ModelRoute;
  video: VideoConfig;
}

const DEFAULTS = {
  agent: "xai:grok-4",
  agentFallback: "openai:gpt-5-mini",
  text: "xai:grok-4",
  image: "openai:gpt-image-1",
  videoText: "fal-ai/kling-video/v2.1/master/text-to-video",
  videoImage: "fal-ai/kling-video/v2.1/standard/image-to-video",
  videoFrames: "fal-ai/kling-video/v2.1/pro/image-to-video",
  videoCaptions: "fal-ai/workflow-utilities/auto-subtitle",
  videoTranslate: "fal-ai/heygen/v2/translate/precision",
  videoUgc: "fal-ai/veo3/fast",
  videoUgcImage: "fal-ai/veo3/fast/image-to-video",
} as const;

/**
 * Interpreta `proveedor:modelo`.
 * @param value Texto de la variable.
 * @throws Error si el proveedor no es soportado.
 */
export function parseRoute(value: string): ModelRoute {
  const [provider, ...rest] = value.split(":");
  const model = rest.join(":");
  if ((provider !== "xai" && provider !== "openai") || !model) throw new Error(`Ruta de modelo inválida: ${value}`);
  return { provider, model };
}

/**
 * Lee la configuración de IA del entorno.
 * @param env Variables (por defecto `process.env`).
 */
export function aiConfig(env: Record<string, string | undefined> = process.env): AiConfig {
  return {
    fake: env.AI_PROVIDER === "fake",
    agent: parseRoute(env.AGENT_MODEL ?? DEFAULTS.agent),
    agentFallback: parseRoute(env.AGENT_FALLBACK_MODEL ?? DEFAULTS.agentFallback),
    text: parseRoute(env.TEXT_MODEL ?? DEFAULTS.text),
    image: parseRoute(env.IMAGE_MODEL ?? DEFAULTS.image),
    video: {
      falKey: env.FAL_KEY || null,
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
