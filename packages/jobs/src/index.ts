/**
 * Colas BullMQ compartidas por `apps/agent` (encola) y `apps/worker` (procesa),
 * y canales de Redis para el progreso. Ver docs/plataforma/07-generacion-colas.md.
 */
import { Queue, type JobsOptions } from "bullmq";
import { Redis } from "ioredis";

export const QUEUES = {
  image: "generate.image",
  text: "generate.text",
  video: "generate.video",
  maintenance: "maintenance",
  export: "export.zip",
  research: "brand.research",
  publishing: "publishing.tick",
  scheduler: "agent.scheduler",
  ads: "ads",
} as const;
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

/** Generación de una imagen ya reservada y registrada como asset `pending`. */
export interface ImageJob {
  assetId: string;
  reservationId: string;
  teamId: string;
  brandId: string;
  threadId: string | null;
  /** Ítem `task` del hilo que muestra el avance. */
  itemId: string | null;
  prompt: string;
  aspectRatio: string;
  referenceAssetIds: string[];
  /**
   * Si la imagen es una slide, el carrusel y su widget: al terminar, el worker
   * cierra el carrusel en vez de actualizar el widget con la slide.
   */
  carousel?: { assetId: string; threadId: string | null; itemId: string | null } | null;
}

/** Generación de un email o artículo de blog. */
export interface TextJob {
  assetId: string;
  reservationId: string;
  teamId: string;
  brandId: string;
  threadId: string | null;
  itemId: string | null;
  kind: "email" | "blog";
  request: string;
  /** Si existe, traduce ese email o blog de la marca en vez de generar. */
  translation?: { sourceAssetId: string; language: string } | null;
  /** Si existe, revisa ese email de la marca según las instrucciones. */
  revision?: { sourceAssetId: string; instructions: string } | null;
  /** Idea del calendario SEO que se está escribiendo con este blog. */
  seoArticleId?: string | null;
}

/**
 * Generación de un video: desde texto o animando una imagen de la Library
 * (`imageAssetId`). La reserva se hizo por segundos.
 */
export interface VideoGenerateJob {
  kind: "generate";
  assetId: string;
  reservationId: string;
  teamId: string;
  brandId: string;
  threadId: string | null;
  itemId: string | null;
  prompt: string;
  aspectRatio: string;
  durationSeconds: number;
  imageAssetId: string | null;
  /** Frame final de la transición; solo junto a `imageAssetId`. */
  lastImageAssetId?: string | null;
}

/** Subtítulos automáticos sobre un video de la marca; tarifa fija por video. */
export interface VideoCaptionsJob {
  kind: "captions";
  assetId: string;
  reservationId: string;
  teamId: string;
  brandId: string;
  threadId: string | null;
  itemId: string | null;
  sourceAssetId: string;
  /** Idioma hablado (ISO 639-1). */
  language: string;
}

/** Recorte de un video de la marca entre dos segundos (ffmpeg local); tarifa fija por edición. */
export interface VideoTrimJob {
  kind: "trim";
  assetId: string;
  reservationId: string;
  teamId: string;
  brandId: string;
  threadId: string | null;
  itemId: string | null;
  sourceAssetId: string;
  startSeconds: number;
  endSeconds: number;
}

/** Doblaje de un video de la marca a otro idioma; la reserva va por segundos del original. */
export interface VideoTranslateJob {
  kind: "translate";
  assetId: string;
  reservationId: string;
  teamId: string;
  brandId: string;
  threadId: string | null;
  itemId: string | null;
  sourceAssetId: string;
  language: string;
}

/** AI UGC: un actor del catálogo dice el guion; la reserva va por segundos. */
export interface VideoUgcJob {
  kind: "ugc";
  assetId: string;
  reservationId: string;
  teamId: string;
  brandId: string;
  threadId: string | null;
  itemId: string | null;
  actorId: string;
  script: string;
  aspectRatio: string;
  durationSeconds: number;
  productAssetId: string | null;
}

export type VideoJob = VideoGenerateJob | VideoTranslateJob | VideoUgcJob | VideoCaptionsJob | VideoTrimJob;

export type MaintenanceJob = { task: "release-stale" | "expire-grants" | "plan-credits" | "daily-bonus" | "purge-trash" | "purge-observability" | "lab-reconcile" | "lab-balance-check" };

/** ZIP de assets de la Library; el id del job es el del export. */
export interface ExportJob {
  brandId: string;
  userId: string;
  assetIds: string[];
}

export interface JobData {
  "generate.image": ImageJob;
  "generate.text": TextJob;
  "generate.video": VideoJob;
  maintenance: MaintenanceJob;
  "export.zip": ExportJob;
  "brand.research": ResearchJob;
  "publishing.tick": PublishingJob;
  "agent.scheduler": SchedulerJob;
  ads: AdsJob;
}

/**
 * Meta Ads: lanza un borrador (`launching`), pausa o reanuda una campaña (pedido
 * por el usuario al agente) o sincroniza métricas de todas las cuentas
 * (`brandId` acota la sincronización a una marca). También lee los anuncios
 * activos de un competidor o de todos los que tocan (`competitors-sync`).
 */
export type AdsJob =
  | { kind: "launch"; brandId: string; draftId: string }
  | { kind: "status"; brandId: string; campaignId: string; status: "active" | "paused" }
  | { kind: "sync"; brandId?: string }
  | { kind: "competitors"; brandId: string; competitorId: string }
  | { kind: "competitors-sync" };

/**
 * Id del job de lanzamiento: uno por borrador y estado, así un doble clic no
 * encola dos lanzamientos.
 * @param draftId Borrador.
 * @param updatedAt Última actualización del borrador.
 */
export function adLaunchJobId(draftId: string, updatedAt: Date): string {
  return `ad-launch-${draftId}-${updatedAt.getTime()}`;
}

/**
 * Pasada del scheduler de tareas programadas. La procesa `apps/agent`, que es
 * quien corre los turnos del agente.
 */
export interface SchedulerJob {
  /** `tick`: tareas programadas; `seo-automations`: ideas y redacción automáticas del calendario SEO. */
  task: "tick" | "seo-automations";
}

/**
 * Pasada periódica que publica lo vencido. El estado vive en Postgres (los
 * posts `scheduled`), así reprogramar o cancelar no exige tocar colas.
 */
export interface PublishingJob {
  task: "social" | "seo";
}

/** Análisis del sitio de una marca para llenar su Brand DNA. */
export interface ResearchJob {
  brandId: string;
  url: string;
}

/**
 * Id del job de research de una marca: uno por corrida, así un reintento manual
 * no choca con el job anterior retenido por BullMQ.
 * @param brandId Marca.
 */
export function researchJobId(brandId: string): string {
  return `research-${brandId}-${Date.now()}`;
}

/** Opciones por cola: reintentos con backoff exponencial y limpieza de completados. */
export const JOB_DEFAULTS: Record<QueueName, JobsOptions> = {
  "generate.image": { attempts: 2, backoff: { type: "exponential", delay: 5_000 }, removeOnComplete: 1_000, removeOnFail: 5_000 },
  "generate.text": { attempts: 2, backoff: { type: "exponential", delay: 5_000 }, removeOnComplete: 1_000, removeOnFail: 5_000 },
  "generate.video": { attempts: 1, removeOnComplete: 500, removeOnFail: 2_000 },
  maintenance: { attempts: 1, removeOnComplete: 100, removeOnFail: 500 },
  // Se conserva un día para que el cliente lea el resultado.
  "export.zip": { attempts: 2, backoff: { type: "exponential", delay: 5_000 }, removeOnComplete: { age: 86_400 }, removeOnFail: { age: 86_400 } },
  "brand.research": { attempts: 2, backoff: { type: "exponential", delay: 10_000 }, removeOnComplete: 500, removeOnFail: 2_000 },
  // Sin reintentos: la siguiente pasada retoma lo pendiente.
  "publishing.tick": { attempts: 1, removeOnComplete: 100, removeOnFail: 500 },
  "agent.scheduler": { attempts: 1, removeOnComplete: 100, removeOnFail: 500 },
  // El lanzamiento no se reintenta solo: el usuario revisa Meta y reintenta.
  ads: { attempts: 1, removeOnComplete: 200, removeOnFail: 1_000 },
};

/** Concurrencia global por cola en un proceso del worker. */
export const QUEUE_CONCURRENCY: Record<QueueName, number> = {
  "generate.image": 8,
  "generate.text": 10,
  "generate.video": 3,
  maintenance: 1,
  "export.zip": 2,
  "brand.research": 2,
  "publishing.tick": 2,
  "agent.scheduler": 1,
  ads: 2,
};

/**
 * Conexión de Redis apta para BullMQ (sin límite de reintentos por comando).
 * @param url `REDIS_URL`.
 */
export function redisConnection(url: string): Redis {
  return new Redis(url, { maxRetriesPerRequest: null, enableReadyCheck: true });
}

/**
 * Id idempotente de un job de generación (BullMQ no admite `:` en ids).
 * @param assetId Asset generado.
 */
export function assetJobId(assetId: string): string {
  return `asset-${assetId}`;
}

/**
 * Crea las colas tipadas sobre una conexión.
 * @param connection Conexión Redis.
 */
export function createQueues(connection: Redis) {
  const make = <N extends QueueName>(name: N) => new Queue<JobData[N]>(name, { connection, defaultJobOptions: JOB_DEFAULTS[name] });
  return {
    image: make(QUEUES.image),
    text: make(QUEUES.text),
    video: make(QUEUES.video),
    maintenance: make(QUEUES.maintenance),
    export: make(QUEUES.export),
    research: make(QUEUES.research),
    publishing: make(QUEUES.publishing),
    scheduler: make(QUEUES.scheduler),
    ads: make(QUEUES.ads),
  };
}
export type Queues = ReturnType<typeof createQueues>;

/* ---------- Progreso por Redis pub/sub ---------- */

export const progressChannel = (threadId: string) => `progress:${threadId}`;
export const creditsChannel = (teamId: string) => `credits:${teamId}`;

/** Mensaje publicado en `progress:{threadId}` cuando cambia un ítem del hilo. */
export type ProgressMessage =
  | { kind: "item"; itemId: string }
  | { kind: "progress"; itemId: string; text: string; percent?: number };
