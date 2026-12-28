/**
 * Proceso del worker (VPS): consume las colas de generación y mantenimiento.
 * Se apaga ordenadamente con SIGTERM/SIGINT esperando los jobs en curso.
 */
import { aiConfig, labPricing } from "@chizpa/ai";
import { providerPricing } from "@chizpa/credits";
import { createDb } from "@chizpa/db";
import { adLibraryFromEnv, adsProviderFromEnv, credentialKeysFromEnv, publishBlogArticle, socialProviderFromEnv } from "@chizpa/integrations";
import {
  type AdsJob,
  createQueues,
  type ExportJob,
  type ImageJob,
  type MaintenanceJob,
  type PublishingJob,
  QUEUE_CONCURRENCY,
  QUEUES,
  redisConnection,
  type ResearchJob,
  type TextJob,
  type VideoJob,
} from "@chizpa/jobs";
import {
  configFromEnv,
  createObservability,
  describeJobFailure,
  installProcessErrorHandlers,
  type Observability,
  setObservability,
} from "@chizpa/observability";
import { createSafeFetcher } from "@chizpa/scrape";
import { createStorage } from "@chizpa/storage";
import { type Job, UnrecoverableError, Worker } from "bullmq";
import pino from "pino";
import type { WorkerDeps } from "./deps";
import { loadEnv } from "./env";
import { createHealthServer, listenHealthServer, workerHealthChecks } from "./health-server";
import { ADS_SYNC_SCHEDULE, processAds } from "./processors/ads";
import { COMPETITORS_SYNC_SCHEDULE } from "./processors/competitors";
import { finishCarouselSlide } from "./processors/carousel";
import { processExport } from "./processors/export";
import { failGeneration, type GenerationJob, isTerminalGenerationError } from "./processors/generation";
import { processImage } from "./processors/image";
import { MAINTENANCE_SCHEDULE, processMaintenance } from "./processors/maintenance";
import { processPublishing, PUBLISHING_SCHEDULE } from "./processors/publishing";
import { failResearch, processResearch } from "./processors/research";
import { failSeoWriting, processText } from "./processors/text";
import { processVideo } from "./processors/video";

/**
 * Envuelve un procesador de generación: en el último intento fallido marca el
 * asset como `failed` y libera los créditos antes de propagar el error. Un error
 * definitivo (Lab no disponible, modelo ausente…) hace lo mismo sin esperar reintentos.
 */
function withFailure<T extends GenerationJob>(
  deps: WorkerDeps,
  run: (data: T, signal?: AbortSignal) => Promise<void>,
  afterFailure?: (data: T) => Promise<void>,
) {
  return async (job: Job<T>, _token?: string, signal?: AbortSignal) => {
    try {
      await run(job.data, signal);
    } catch (error) {
      const terminal = isTerminalGenerationError(error);
      const lastAttempt = terminal || job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      deps.log.error({ err: error, jobId: job.id, lastAttempt }, "falló la generación");
      if (lastAttempt) {
        await failGeneration(deps, job.data, error);
        await afterFailure?.(job.data);
      }
      // Sin reintentos de la cola: el asset ya quedó fallido y la reserva liberada.
      throw terminal ? Object.assign(new UnrecoverableError(error instanceof Error ? error.message : "Fallo definitivo de la generación"), { cause: error }) : error;
    }
  };
}

/**
 * Envía a observabilidad los jobs que agotaron sus intentos y los errores del
 * worker. Solo lleva contexto de cola/job (id, nombre, intentos), nunca el payload.
 * @param worker Worker de BullMQ.
 * @param capture Función de captura de errores.
 */
function reportWorkerFailures(worker: Worker, capture: Observability["captureError"]): void {
  worker.on("failed", (job, error) => {
    const { final, context } = describeJobFailure(worker.name, job, error);
    if (final) void capture(error, context);
  });
  worker.on("error", (error) => void capture(error, { queue: worker.name, kind: "worker-error" }));
}

async function main(): Promise<void> {
  const env = loadEnv();
  // Falla al arrancar si PROVIDER_PRICING_JSON o LAB_CREDIT_USD_BY_MODEL son inválidos, en vez de en el primer job con costo.
  providerPricing(process.env);
  labPricing(process.env);
  const log = pino({ level: env.LOG_LEVEL });
  const connection = redisConnection(env.REDIS_URL);
  const db = createDb(env.DATABASE_URL);
  const observability = createObservability({ db, config: configFromEnv("worker"), logger: log });
  setObservability(observability);
  installProcessErrorHandlers(observability.captureError);
  const deps: WorkerDeps = {
    db,
    publisher: redisConnection(env.REDIS_URL),
    storage: createStorage({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      bucket: env.S3_BUCKET,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      publicUrl: env.S3_PUBLIC_URL,
    }),
    ai: aiConfig(),
    fetcher: createSafeFetcher(),
    social: socialProviderFromEnv(),
    ads: adsProviderFromEnv(),
    adLibrary: adLibraryFromEnv(),
    blog: {
      credentialsKey: credentialKeysFromEnv(process.env),
      publish: (destination, article) => publishBlogArticle(destination, article, { timeoutMs: env.BLOG_TIMEOUT_MS }),
    },
    log,
  };
  await deps.storage.ensureBucket();

  const workers = [
    new Worker<ImageJob>(
      QUEUES.image,
      withFailure(deps, (data, signal) => processImage(deps, data, signal), (data) => finishCarouselSlide(deps, data)),
      { connection, concurrency: QUEUE_CONCURRENCY[QUEUES.image] },
    ),
    new Worker<TextJob>(QUEUES.text, withFailure(deps, (data, signal) => processText(deps, data, signal), (data) => failSeoWriting(deps, data)), {
      connection,
      concurrency: QUEUE_CONCURRENCY[QUEUES.text],
    }),
    new Worker<VideoJob>(QUEUES.video, withFailure(deps, (data, signal) => processVideo(deps, data, signal)), {
      connection,
      concurrency: QUEUE_CONCURRENCY[QUEUES.video],
      // Un video tarda minutos: el lock se renueva mientras el job corre.
      lockDuration: 120_000,
    }),
    new Worker<MaintenanceJob>(
      QUEUES.maintenance,
      async (job) => {
        const affected = await processMaintenance(deps, job.data);
        log.info({ task: job.data.task, affected }, "mantenimiento");
      },
      { connection, concurrency: QUEUE_CONCURRENCY[QUEUES.maintenance] },
    ),
    new Worker<ExportJob>(QUEUES.export, async (job) => processExport(deps, job.id!, job.data), {
      connection,
      concurrency: QUEUE_CONCURRENCY[QUEUES.export],
    }),
    new Worker<ResearchJob>(
      QUEUES.research,
      async (job, _token, signal) => {
        try {
          await processResearch(deps, job.data, signal);
        } catch (error) {
          const final = error instanceof UnrecoverableError || job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
          log.warn({ err: error, brandId: job.data.brandId, final }, "falló el research");
          if (final) await failResearch(deps, job.data.brandId, error);
          throw error;
        }
      },
      { connection, concurrency: QUEUE_CONCURRENCY[QUEUES.research] },
    ),
    new Worker<PublishingJob>(
      QUEUES.publishing,
      async (job) => {
        const processed = await processPublishing(deps, job.data);
        if (processed > 0) log.info({ task: job.data.task, processed }, "publicación");
      },
      { connection, concurrency: QUEUE_CONCURRENCY[QUEUES.publishing] },
    ),
    new Worker<AdsJob>(QUEUES.ads, async (job) => processAds(deps, job.data), {
      connection,
      concurrency: QUEUE_CONCURRENCY[QUEUES.ads],
    }),
  ];
  for (const worker of workers) reportWorkerFailures(worker, observability.captureError);

  const queues = createQueues(connection);
  for (const [task, pattern] of Object.entries(MAINTENANCE_SCHEDULE)) {
    await queues.maintenance.upsertJobScheduler(task, { pattern }, { name: task, data: { task: task as MaintenanceJob["task"] } });
  }
  for (const [task, pattern] of Object.entries(PUBLISHING_SCHEDULE)) {
    await queues.publishing.upsertJobScheduler(`publishing-${task}`, { pattern }, { name: task, data: { task: task as PublishingJob["task"] } });
  }
  await queues.ads.upsertJobScheduler("ads-sync", { pattern: ADS_SYNC_SCHEDULE }, { name: "sync", data: { kind: "sync" } });
  await queues.ads.upsertJobScheduler(
    "competitors-sync",
    { pattern: COMPETITORS_SYNC_SCHEDULE },
    { name: "competitors-sync", data: { kind: "competitors-sync" } },
  );
  const healthServer = createHealthServer(workerHealthChecks(deps));
  await listenHealthServer(healthServer, env.WORKER_HEALTH_PORT, env.WORKER_HEALTH_HOST);
  log.info({ ai: deps.ai.fake ? "fake" : "real", social: deps.social.name, ads: deps.ads.name, adLibrary: deps.adLibrary.name }, "worker listo");

  const shutdown = async (signal: string) => {
    log.info({ signal }, "apagando worker");
    healthServer.close();
    await Promise.all(workers.map((worker) => worker.close()));
    await Promise.all(Object.values(queues).map((queue) => queue.close()));
    await deps.fetcher.close();
    await deps.db.$client.end();
    deps.publisher.disconnect();
    connection.disconnect();
    process.exit(0);
  };
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
