/**
 * Carga de las colas BullMQ: rendimiento crudo sobre Redis, drenaje real de
 * `generate.image` y `generate.text` con el worker (proveedor `fake`),
 * idempotencia, fallos con liberación de créditos y recuperación tras un
 * `kill -9` del worker. Verifica que los créditos queden exactos.
 * Uso: `npx tsx scripts/load/queues.ts [--reset] [--quick]` desde la raíz del repo.
 */
import { balanceOf, reconcile, reserve } from "@chizpa/credits";
import { type Database, schema } from "@chizpa/db";
import { assetJobId, createQueues, type ImageJob, redisConnection, type TextJob } from "@chizpa/jobs";
import { type Job, Queue, Worker } from "bullmq";
import { and, count, eq, sql } from "drizzle-orm";
import { loadConfig, type LoadConfig } from "./lib/config";
import { createTeam, ensureLoadBucket, ensureLoadDatabase, flushLoadRedis, type Fixture } from "./lib/fixtures";
import { type ManagedProcess, startWorker, withResourceSampling } from "./lib/processes";
import { runPool } from "./lib/sse-client";
import { check, saveResult, sleep, summarize } from "./lib/stats";

const HUNDREDTHS = 100;
const POLL_MS = 250;
const quick = process.argv.includes("--quick");
const { creativeAssets, creditReservations } = schema;

type Queues = ReturnType<typeof createQueues>;
type Redis = ReturnType<typeof redisConnection>;

interface Env {
  config: LoadConfig;
  db: Database;
  redis: Redis;
  queues: Queues;
}

/** Bytes de memoria usados por Redis (INFO memory). */
async function redisUsedMemory(redis: Redis): Promise<number> {
  const info = await redis.info("memory");
  return Number(/used_memory:(\d+)/.exec(info)?.[1] ?? 0);
}

/** Cola BullMQ efímera para medir el rendimiento crudo de Redis. */
async function rawQueueScenario(env: Env) {
  const total = quick ? 2_000 : 10_000;
  const rows = [];
  for (const concurrency of [1, 8, 32]) {
    const name = `load.noop.${concurrency}`;
    const queue = new Queue(name, { connection: env.redis });
    const memBefore = await redisUsedMemory(env.redis);
    const t0 = performance.now();
    for (let offset = 0; offset < total; offset += 500) {
      await queue.addBulk(Array.from({ length: Math.min(500, total - offset) }, (_, i) => ({ name: "noop", data: { n: offset + i, pad: "x".repeat(200) } })));
    }
    const enqueueSeconds = (performance.now() - t0) / 1000;
    const memAfter = await redisUsedMemory(env.redis);
    const waits: number[] = [];
    const workerConnection = redisConnection(env.config.redisUrl);
    const worker = new Worker(
      name,
      async (job: Job) => {
        waits.push(Date.now() - job.timestamp);
      },
      { connection: workerConnection, concurrency },
    );
    const t1 = performance.now();
    await worker.waitUntilReady();
    while (waits.length < total) await sleep(50);
    const processSeconds = (performance.now() - t1) / 1000;
    await worker.close();
    workerConnection.disconnect();
    await queue.obliterate({ force: true });
    await queue.close();
    rows.push({
      concurrency,
      jobs: total,
      enqueuePerSecond: Math.round(total / enqueueSeconds),
      processPerSecond: Math.round(total / processSeconds),
      waitMs: summarize(waits),
      redisBytesPerQueuedJob: Math.round((memAfter - memBefore) / total),
    });
    console.log(`bullmq crudo c=${concurrency}: enqueue ${rows.at(-1)!.enqueuePerSecond}/s, proceso ${rows.at(-1)!.processPerSecond}/s, ~${rows.at(-1)!.redisBytesPerQueuedJob} B/job`);
  }
  return rows;
}

/** Crea assets `pending` con su reserva (`asset:{id}`) como lo hace la tool del agente. */
async function seedJobs(env: Env, team: Fixture, kind: "image" | "email", n: number, extra: Partial<TextJob> = {}): Promise<(ImageJob | TextJob)[]> {
  const operation = kind === "image" ? "chat_image" : "email_concept";
  const jobs = await runPool(8, n, async (i) => {
    const [asset] = await env.db
      .insert(creativeAssets)
      .values({ brandId: team.brandId, teamId: team.teamId, createdBy: team.userId, assetType: kind, status: "pending", prompt: `carga ${kind} ${i}` })
      .returning({ id: creativeAssets.id });
    const reservation = await reserve(env.db, { teamId: team.teamId, operation, ref: `asset:${asset!.id}`, userId: team.userId });
    const base = { assetId: asset!.id, reservationId: reservation.id, teamId: team.teamId, brandId: team.brandId, threadId: null, itemId: null };
    return kind === "image"
      ? ({ ...base, prompt: `Paisaje de carga ${i}`, aspectRatio: "1:1", referenceAssetIds: [] } satisfies ImageJob)
      : ({ ...base, kind: "email", request: `Email de carga ${i}`, ...extra } satisfies TextJob);
  });
  return jobs;
}

/** Cuenta assets por estado del equipo. */
async function assetStates(db: Database, teamId: string): Promise<Record<string, number>> {
  const rows = await db.select({ status: creativeAssets.status, n: count() }).from(creativeAssets).where(eq(creativeAssets.teamId, teamId)).groupBy(creativeAssets.status);
  return Object.fromEntries(rows.map((r) => [r.status, r.n]));
}

/** Espera a que todos los assets del equipo salgan de pending/processing. */
async function waitDrained(env: Env, teamId: string, timeoutMs: number, onTick?: () => Promise<void>): Promise<{ seconds: number; states: Record<string, number> }> {
  const t0 = performance.now();
  for (;;) {
    const states = await assetStates(env.db, teamId);
    if ((states.pending ?? 0) + (states.processing ?? 0) === 0) {
      const seconds = (performance.now() - t0) / 1000;
      await waitSettled(env.db, teamId);
      return { seconds, states };
    }
    if (performance.now() - t0 > timeoutMs) return { seconds: (performance.now() - t0) / 1000, states };
    await onTick?.();
    await sleep(POLL_MS);
  }
}

/**
 * Espera a que no queden reservas `held`: el asset pasa a `ready` un instante
 * antes de que el worker capture la reserva.
 */
async function waitSettled(db: Database, teamId: string, timeoutMs = 60_000): Promise<void> {
  const t0 = performance.now();
  while (performance.now() - t0 < timeoutMs) {
    const [row] = await db.select({ n: count() }).from(creditReservations).where(and(eq(creditReservations.teamId, teamId), eq(creditReservations.status, "held")));
    if ((row?.n ?? 0) === 0) return;
    await sleep(POLL_MS);
  }
}

/** Reservas del equipo por estado, en créditos. */
async function reservationTotals(db: Database, teamId: string) {
  const rows = await db
    .select({ status: creditReservations.status, n: count(), total: sql<string>`coalesce(sum(${creditReservations.amountHundredths}), 0)` })
    .from(creditReservations)
    .where(eq(creditReservations.teamId, teamId))
    .groupBy(creditReservations.status);
  return Object.fromEntries(rows.map((r) => [r.status, { n: r.n, credits: Number(r.total) / HUNDREDTHS }]));
}

/** Tiempos de espera y de ejecución de los jobs completados de una cola. */
async function jobTimings(queue: Queues["image"] | Queues["text"], limit: number) {
  const jobs = await queue.getJobs(["completed"], 0, limit - 1);
  const waits = jobs.flatMap((j) => (j.processedOn ? [j.processedOn - j.timestamp] : []));
  const runs = jobs.flatMap((j) => (j.processedOn && j.finishedOn ? [j.finishedOn - j.processedOn] : []));
  return { sampled: jobs.length, waitMs: summarize(waits), runMs: summarize(runs) };
}

/** Drenaje de una ráfaga mezclada de imágenes y emails con el worker real. */
async function drainScenario(env: Env, worker: ManagedProcess) {
  const images = quick ? 100 : 300;
  const emails = quick ? 50 : 150;
  const team = await createTeam(env.db, 5_000, "drain");
  const imageJobs = (await seedJobs(env, team, "image", images)) as ImageJob[];
  const emailJobs = (await seedJobs(env, team, "email", emails)) as TextJob[];
  const sampled = await withResourceSampling(worker, async () => {
    let maxBacklog = 0;
    const t0 = performance.now();
    await Promise.all([
      env.queues.image.addBulk(imageJobs.map((data) => ({ name: "image", data, opts: { jobId: assetJobId(data.assetId) } }))),
      env.queues.text.addBulk(emailJobs.map((data) => ({ name: "email", data, opts: { jobId: assetJobId(data.assetId) } }))),
    ]);
    const enqueueMs = performance.now() - t0;
    const drained = await waitDrained(env, team.teamId, 300_000, async () => {
      const counts = await env.queues.image.getJobCounts("wait", "active");
      maxBacklog = Math.max(maxBacklog, (counts.wait ?? 0) + (counts.active ?? 0));
    });
    return { enqueueMs, maxBacklog, ...drained };
  });
  const { value } = sampled;
  const totals = await reservationTotals(env.db, team.teamId);
  const balance = await balanceOf(env.db, team.teamId);
  const recon = await reconcile(env.db, team.teamId);
  const expectedCredits = images * 1 + emails * 1;
  const result = {
    images,
    emails,
    enqueueMs: Math.round(value.enqueueMs),
    drainSeconds: Number(value.seconds.toFixed(1)),
    jobsPerSecond: Number(((images + emails) / value.seconds).toFixed(1)),
    maxImageBacklog: value.maxBacklog,
    workerCpuPercent: sampled.cpuPercent,
    workerPeakRssMb: sampled.peakRssMb,
    image: await jobTimings(env.queues.image, images),
    text: await jobTimings(env.queues.text, emails),
  };
  return {
    result,
    checks: [
      check("drenaje: todos los assets ready", (value.states.ready ?? 0) === images + emails, value.states),
      check("drenaje: créditos capturados = jobs", totals.captured?.credits === expectedCredits && !totals.held, totals),
      check("drenaje: saldo exacto (5000 - jobs)", balance.availableHundredths === (5_000 - expectedCredits) * HUNDREDTHS && balance.reservedHundredths === 0, balance),
      check("drenaje: reconcile ok", recon.ok, recon),
    ],
  };
}

/** El mismo `jobId` no duplica el job y dos jobs del mismo asset cobran una vez. */
async function idempotenceScenario(env: Env) {
  const team = await createTeam(env.db, 100, "idem");
  const [job] = (await seedJobs(env, team, "image", 1)) as ImageJob[];
  const jobId = assetJobId(job!.assetId);
  await env.queues.image.pause();
  await Promise.all(Array.from({ length: 50 }, () => env.queues.image.add("image", job!, { jobId })));
  const waiting = await env.queues.image.getWaitingCount();
  await env.queues.image.resume();
  // Dos jobs con ids distintos para el mismo asset y la misma reserva (re-encolado tras un fallo).
  const [twin] = (await seedJobs(env, team, "image", 1)) as ImageJob[];
  // Ids únicos por ejecución: BullMQ conserva los jobs completados y rechazaría un id repetido.
  const run = Date.now();
  await Promise.all([env.queues.image.add("image", twin!, { jobId: `twin-a-${run}` }), env.queues.image.add("image", twin!, { jobId: `twin-b-${run}` })]);
  const drained = await waitDrained(env, team.teamId, 60_000);
  const totals = await reservationTotals(env.db, team.teamId);
  const balance = await balanceOf(env.db, team.teamId);
  const recon = await reconcile(env.db, team.teamId);
  return [
    check("idempotencia: 50 add() con el mismo jobId -> 1 job encolado", waiting === 1, { waiting }),
    check("idempotencia: assets ready", (drained.states.ready ?? 0) === 2, drained.states),
    check("idempotencia: dos jobs sobre el mismo asset cobran una vez (2 créditos de 100)", totals.captured?.credits === 2 && balance.availableHundredths === 98 * HUNDREDTHS, { totals, balance }),
    check("idempotencia: reconcile ok", recon.ok, recon),
  ];
}

/** Assets borrados antes de procesarse y jobs que fallan: la reserva se libera, no se cobra. */
async function failureScenario(env: Env) {
  const team = await createTeam(env.db, 100, "fail");
  const deleted = (await seedJobs(env, team, "image", 10)) as ImageJob[];
  await env.db.update(creativeAssets).set({ deletedAt: new Date() }).where(and(eq(creativeAssets.teamId, team.teamId), eq(creativeAssets.assetType, "image")));
  // Email que pide traducir un origen inexistente: falla en cada intento (2 intentos, backoff 5 s).
  const missing = "00000000-0000-7000-8000-000000000000";
  const failing = (await seedJobs(env, team, "email", 10, { translation: { sourceAssetId: missing, language: "en" } })) as TextJob[];
  await Promise.all([
    env.queues.image.addBulk(deleted.map((data) => ({ name: "image", data, opts: { jobId: assetJobId(data.assetId) } }))),
    env.queues.text.addBulk(failing.map((data) => ({ name: "email", data, opts: { jobId: assetJobId(data.assetId) } }))),
  ]);
  const t0 = performance.now();
  for (;;) {
    const totals = await reservationTotals(env.db, team.teamId);
    if (!totals.held) break;
    if (performance.now() - t0 > 90_000) break;
    await sleep(500);
  }
  const seconds = (performance.now() - t0) / 1000;
  const totals = await reservationTotals(env.db, team.teamId);
  const states = await assetStates(env.db, team.teamId);
  const balance = await balanceOf(env.db, team.teamId);
  const recon = await reconcile(env.db, team.teamId);
  return {
    secondsToSettle: Number(seconds.toFixed(1)),
    checks: [
      check("fallos: 20 reservas liberadas y ninguna cobrada", totals.released?.n === 20 && !totals.captured && !totals.held, totals),
      check("fallos: los 10 emails con error quedan failed", states.failed === 10, states),
      check("fallos: saldo intacto (100)", balance.availableHundredths === 100 * HUNDREDTHS && balance.reservedHundredths === 0, balance),
      check("fallos: reconcile ok", recon.ok, recon),
    ],
  };
}

/** `kill -9` del worker con jobs activos: al reiniciar todo termina una vez y sin doble cobro. */
async function crashScenario(env: Env, worker: ManagedProcess) {
  const jobsTotal = quick ? 60 : 150;
  const team = await createTeam(env.db, 5_000, "crash");
  const jobs = (await seedJobs(env, team, "image", jobsTotal)) as ImageJob[];
  await env.queues.image.addBulk(jobs.map((data) => ({ name: "image", data, opts: { jobId: assetJobId(data.assetId) } })));
  while (((await assetStates(env.db, team.teamId)).ready ?? 0) < Math.floor(jobsTotal / 4)) await sleep(100);
  await worker.stop("SIGKILL");
  const killedAt = performance.now();
  const afterKill = await assetStates(env.db, team.teamId);
  const active = (await env.queues.image.getJobCounts("active")).active ?? 0;
  const replacement = await startWorker(env.config);
  const drained = await waitDrained(env, team.teamId, 180_000);
  const recoverySeconds = (performance.now() - killedAt) / 1000;
  const totals = await reservationTotals(env.db, team.teamId);
  const balance = await balanceOf(env.db, team.teamId);
  const recon = await reconcile(env.db, team.teamId);
  const result = { jobs: jobsTotal, readyAtKill: afterKill.ready ?? 0, activeAtKill: active, recoverySeconds: Number(recoverySeconds.toFixed(1)), drainStates: drained.states };
  return {
    replacement,
    result,
    checks: [
      check("crash: tras el kill -9 quedaron jobs activos huérfanos", active > 0, { active }),
      check("crash: todos los assets terminan ready", (drained.states.ready ?? 0) === jobsTotal, drained.states),
      check("crash: cada job se cobró una sola vez", totals.captured?.credits === jobsTotal && !totals.held, totals),
      check("crash: saldo exacto", balance.availableHundredths === (5_000 - jobsTotal) * HUNDREDTHS && balance.reservedHundredths === 0, balance),
      check("crash: reconcile ok", recon.ok, recon),
    ],
  };
}

async function main(): Promise<void> {
  const config = loadConfig();
  const reset = process.argv.includes("--reset");
  const db = await ensureLoadDatabase(config, reset);
  if (reset) await flushLoadRedis(config.redisUrl);
  await ensureLoadBucket(config);
  const redis = redisConnection(config.redisUrl);
  const queues = createQueues(redis);
  const env: Env = { config, db, redis, queues };
  let worker: ManagedProcess | undefined;
  try {
    const raw = await rawQueueScenario(env);
    worker = await startWorker(config);
    const drain = await drainScenario(env, worker);
    console.log(`drenaje: ${drain.result.jobsPerSecond} jobs/s, imagen espera p95=${drain.result.image.waitMs.p95}ms ejecución p95=${drain.result.image.runMs.p95}ms workerCPU=${drain.result.workerCpuPercent}%`);
    const idempotence = await idempotenceScenario(env);
    const failures = await failureScenario(env);
    const crash = await crashScenario(env, worker);
    worker = crash.replacement;
    const checks = [...drain.checks, ...idempotence, ...failures.checks, ...crash.checks];
    saveResult("queues", { generatedAt: new Date().toISOString(), aiProvider: "fake", raw, drain: drain.result, failures: { secondsToSettle: failures.secondsToSettle }, crash: crash.result, checks });
    if (checks.some((c) => !c.ok)) process.exitCode = 1;
  } finally {
    await worker?.stop();
    await Promise.all(Object.values(queues).map((queue) => queue.close()));
    redis.disconnect();
    await db.$client.end({ timeout: 5 });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
