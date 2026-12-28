/**
 * Carga del agente (`apps/agent`) y del camino chat -> cola -> worker con
 * `AI_PROVIDER=fake` (ningún proveedor real). Mide p50/p95, errores y
 * throughput, y verifica que los créditos no se gasten de más bajo concurrencia.
 * Uso: `npx tsx scripts/load/agent.ts [--reset] [--quick]` desde la raíz del repo.
 */
import { balanceOf, reconcile } from "@chizpa/credits";
import { type Database, schema } from "@chizpa/db";
import { and, count, eq, sql } from "drizzle-orm";
import { loadConfig, type LoadConfig } from "./lib/config";
import { createTeam, ensureLoadBucket, ensureLoadDatabase, flushLoadRedis, type Fixture } from "./lib/fixtures";
import { type ManagedProcess, startAgent, startWorker, withResourceSampling } from "./lib/processes";
import { runPool, sendTurn, signAgentToken, type TurnResult } from "./lib/sse-client";
import { check, saveResult, sleep, summarize } from "./lib/stats";

const PORT = 4101;
const LIMITED_PORT = 4102;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const HUNDREDTHS = 100;
const OK_STATUSES = new Set(["idle", "awaiting_input"]);
const TEXT_PROMPT = "Hola, cuéntame qué puedes hacer por mi marca esta semana";
const IMAGE_PROMPT = "Genera una imagen de un paisaje nocturno en tonos violeta";

const quick = process.argv.includes("--quick");

interface Env {
  config: LoadConfig;
  db: Database;
  agent: ManagedProcess;
  worker: ManagedProcess;
}

/** Un turno es correcto si respondió 200, terminó en un estado sano y sin evento de error. */
const isOk = (r: TurnResult): boolean => r.status === 200 && r.doneStatus !== null && OK_STATUSES.has(r.doneStatus) && !r.errorCode && !r.failure;

/** Agrupa los turnos fallidos por causa. */
function errorBreakdown(results: TurnResult[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of results) {
    if (isOk(r)) continue;
    const key = r.failure ?? r.errorCode ?? (r.status !== 200 ? `http_${r.status}` : `done_${r.doneStatus}`);
    out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}

/** Resume una tanda de turnos. */
function aggregate(results: TurnResult[], wallMs: number) {
  const good = results.filter(isOk);
  return {
    turns: results.length,
    ok: good.length,
    errors: errorBreakdown(results),
    throughputPerSecond: Number((good.length / (wallMs / 1000)).toFixed(1)),
    wallSeconds: Number((wallMs / 1000).toFixed(1)),
    ttfbMs: summarize(good.map((r) => r.ttfbMs)),
    doneMs: summarize(good.map((r) => r.doneMs)),
    closeMs: summarize(good.map((r) => r.closeMs)),
  };
}

/**
 * Ejecuta una tanda de hilos nuevos con `concurrency` usuarios virtuales y
 * mide CPU/RSS del agente y del worker mientras dura.
 */
async function runLevel(env: Env, team: Fixture, token: string, concurrency: number, total: number, prompt: string) {
  const t0 = performance.now();
  const sampled = await withResourceSampling(env.worker, () =>
    withResourceSampling(env.agent, () => runPool(concurrency, total, () => sendTurn(BASE_URL, token, `/v1/brands/${team.brandId}/threads`, prompt))),
  );
  const wallMs = performance.now() - t0;
  const results = sampled.value.value;
  return {
    concurrency,
    ...aggregate(results, wallMs),
    agentCpuPercent: sampled.value.cpuPercent,
    agentPeakRssMb: sampled.value.peakRssMb,
    workerCpuPercent: sampled.cpuPercent,
    workerPeakRssMb: sampled.peakRssMb,
    results,
  };
}

/** Quita los resultados crudos antes de guardar. */
const strip = <T extends { results: unknown }>({ results: _results, ...rest }: T) => rest;

/** Chat de texto: sin colas, mide el camino HTTP + SSE + Postgres + Redis. */
async function chatScenario(env: Env) {
  const team = await createTeam(env.db, 100_000, "chat");
  const token = await signAgentToken(env.config.jwtSecret, { userId: team.userId, teamId: team.teamId, brandId: team.brandId });
  const levels = quick ? [1, 10, 50] : [1, 10, 25, 50, 100, 200];
  const rows = [];
  for (const concurrency of levels) {
    const level = await runLevel(env, team, token, concurrency, Math.max(40, concurrency * 4), TEXT_PROMPT);
    console.log(`chat c=${concurrency}: ok ${level.ok}/${level.turns} ${level.throughputPerSecond}/s done p50=${level.doneMs.p50}ms p95=${level.doneMs.p95}ms agentCPU=${level.agentCpuPercent}%`);
    rows.push(strip(level));
  }
  const recon = await reconcile(env.db, team.teamId);
  return { levels: rows, checks: [check("chat: reconcile ok tras la carga", recon.ok, recon)] };
}

/** Imagen: el stream sigue abierto hasta que el worker deja el asset listo. */
async function imageScenario(env: Env) {
  const team = await createTeam(env.db, 100_000, "image");
  const token = await signAgentToken(env.config.jwtSecret, { userId: team.userId, teamId: team.teamId, brandId: team.brandId });
  const levels = quick ? [10] : [10, 40];
  const rows = [];
  for (const concurrency of levels) {
    const level = await runLevel(env, team, token, concurrency, concurrency * 3, IMAGE_PROMPT);
    console.log(`imagen c=${concurrency}: ok ${level.ok}/${level.turns} done p50=${level.doneMs.p50}ms cierre(asset listo) p50=${level.closeMs.p50}ms p95=${level.closeMs.p95}ms workerCPU=${level.workerCpuPercent}%`);
    rows.push(strip(level));
  }
  const { creativeAssets, creditReservations } = schema;
  const byStatus = await env.db.select({ status: creativeAssets.status, n: count() }).from(creativeAssets).where(eq(creativeAssets.teamId, team.teamId)).groupBy(creativeAssets.status);
  const held = await env.db.select({ n: count() }).from(creditReservations).where(and(eq(creditReservations.teamId, team.teamId), eq(creditReservations.status, "held")));
  const recon = await reconcile(env.db, team.teamId);
  const readyN = byStatus.find((s) => s.status === "ready")?.n ?? 0;
  const totalAssets = byStatus.reduce((sum, s) => sum + s.n, 0);
  return {
    levels: rows,
    checks: [
      check("imagen: todos los assets quedaron ready", readyN === totalAssets && totalAssets > 0, { readyN, totalAssets }),
      check("imagen: sin reservas held colgadas", (held[0]?.n ?? 0) === 0, held[0]),
      check("imagen: reconcile ok", recon.ok, recon),
    ],
  };
}

/** Veinte mensajes simultáneos al mismo hilo: solo uno corre y solo uno cobra. */
async function sameThreadScenario(env: Env) {
  const team = await createTeam(env.db, 50, "lock");
  const token = await signAgentToken(env.config.jwtSecret, { userId: team.userId, teamId: team.teamId, brandId: team.brandId });
  const first = await sendTurn(BASE_URL, token, `/v1/brands/${team.brandId}/threads`, TEXT_PROMPT);
  const threadPath = `/v1/threads/${first.threadId}/messages`;
  const burst = await Promise.all(Array.from({ length: 20 }, () => sendTurn(BASE_URL, token, threadPath, TEXT_PROMPT)));
  const accepted = burst.filter((r) => r.status === 200).length;
  const conflicts = burst.filter((r) => r.status === 409).length;
  const balance = await balanceOf(env.db, team.teamId);
  const recon = await reconcile(env.db, team.teamId);
  return {
    accepted,
    conflicts,
    checks: [
      check("mismo hilo: 1 de 20 aceptado, 19 con 409", accepted === 1 && conflicts === 19, { accepted, conflicts }),
      check("mismo hilo: se cobraron 2 créditos (hilo inicial + 1 mensaje)", balance.availableHundredths === 48 * HUNDREDTHS && balance.reservedHundredths === 0, balance),
      check("mismo hilo: reconcile ok", recon.ok, recon),
    ],
  };
}

/** Saldo para 20 mensajes y 60 hilos simultáneos: exactamente 20 turnos cobrados. */
async function creditExhaustionScenario(env: Env) {
  const team = await createTeam(env.db, 20, "exhaust");
  const token = await signAgentToken(env.config.jwtSecret, { userId: team.userId, teamId: team.teamId, brandId: team.brandId });
  const results = await Promise.all(Array.from({ length: 60 }, () => sendTurn(BASE_URL, token, `/v1/brands/${team.brandId}/threads`, TEXT_PROMPT)));
  const { creditReservations, threadItems, threads } = schema;
  const captured = await env.db.select({ n: count() }).from(creditReservations).where(and(eq(creditReservations.teamId, team.teamId), eq(creditReservations.status, "captured")));
  const topups = await env.db
    .select({ n: count() })
    .from(threadItems)
    .innerJoin(threads, eq(threads.id, threadItems.threadId))
    .where(and(eq(threads.teamId, team.teamId), eq(threadItems.type, "widget"), sql`${threadItems.payload}->'widget'->>'kind' = 'topup'`));
  const balance = await balanceOf(env.db, team.teamId);
  const recon = await reconcile(env.db, team.teamId);
  return {
    http200: results.filter((r) => r.status === 200).length,
    chargedTurns: captured[0]?.n ?? 0,
    topupWidgets: topups[0]?.n ?? 0,
    checks: [
      check("agotamiento: exactamente 20 turnos cobrados de 60", (captured[0]?.n ?? 0) === 20, captured[0]),
      check("agotamiento: los otros 40 recibieron el widget de recarga", (topups[0]?.n ?? 0) === 40, topups[0]),
      check("agotamiento: saldo final 0 y nada reservado (sin gasto de más)", balance.availableHundredths === 0 && balance.reservedHundredths === 0, balance),
      check("agotamiento: reconcile ok", recon.ok, recon),
    ],
  };
}

/**
 * Límite de mensajes por usuario con la configuración de producción (20/min):
 * un agente aparte con los valores por defecto recibe 30 hilos simultáneos de un
 * mismo usuario; deben cobrarse exactamente 20 y el resto debe rechazarse con 429 sin cobrar.
 */
async function messageLimitScenario(env: Env) {
  const limited = await startAgent(env.config, LIMITED_PORT, { productionLimits: true });
  try {
    const team = await createTeam(env.db, 100, "ratelimit");
    const token = await signAgentToken(env.config.jwtSecret, { userId: team.userId, teamId: team.teamId, brandId: team.brandId });
    const results = await Promise.all(Array.from({ length: 30 }, () => sendTurn(`http://127.0.0.1:${LIMITED_PORT}`, token, `/v1/brands/${team.brandId}/threads`, TEXT_PROMPT)));
    const accepted = results.filter(isOk).length;
    const limitedCount = results.filter((r) => r.status === 429).length;
    const balance = await balanceOf(env.db, team.teamId);
    const recon = await reconcile(env.db, team.teamId);
    return {
      accepted,
      limited: limitedCount,
      checks: [
        check("límite de mensajes: 20 aceptados y 10 con 429 (30 simultáneos de un usuario)", accepted === 20 && limitedCount === 10, { accepted, limited: limitedCount }),
        check("límite de mensajes: solo se cobraron los 20 aceptados", balance.availableHundredths === 80 * HUNDREDTHS && balance.reservedHundredths === 0, balance),
        check("límite de mensajes: reconcile ok", recon.ok, recon),
      ],
    };
  } finally {
    await limited.stop();
  }
}

/** Saldo para 20 pedidos de imagen (2 créditos c/u) y 30 simultáneos: nunca se gasta de más. */
async function imageExhaustionScenario(env: Env) {
  const team = await createTeam(env.db, 40, "imgx");
  const token = await signAgentToken(env.config.jwtSecret, { userId: team.userId, teamId: team.teamId, brandId: team.brandId });
  const results = await Promise.all(Array.from({ length: 30 }, () => sendTurn(BASE_URL, token, `/v1/brands/${team.brandId}/threads`, IMAGE_PROMPT)));
  const { creativeAssets, creditReservations } = schema;
  const rows = await env.db
    .select({ operation: creditReservations.operation, status: creditReservations.status, n: count(), total: sql<string>`coalesce(sum(${creditReservations.amountHundredths}), 0)` })
    .from(creditReservations)
    .where(eq(creditReservations.teamId, team.teamId))
    .groupBy(creditReservations.operation, creditReservations.status);
  const spent = rows.filter((r) => r.status === "captured").reduce((sum, r) => sum + Number(r.total), 0);
  const held = rows.filter((r) => r.status === "held").reduce((sum, r) => sum + r.n, 0);
  const images = await env.db.select({ status: creativeAssets.status, n: count() }).from(creativeAssets).where(eq(creativeAssets.teamId, team.teamId)).groupBy(creativeAssets.status);
  const readyImages = images.find((i) => i.status === "ready")?.n ?? 0;
  const imageCaptures = rows.find((r) => r.operation === "chat_image" && r.status === "captured")?.n ?? 0;
  const balance = await balanceOf(env.db, team.teamId);
  const recon = await reconcile(env.db, team.teamId);
  return {
    http200: results.filter((r) => r.status === 200).length,
    spentCredits: spent / HUNDREDTHS,
    readyImages,
    checks: [
      check("imagen+saldo: lo gastado nunca supera el saldo inicial (40)", spent <= 40 * HUNDREDTHS, { spentHundredths: spent }),
      check("imagen+saldo: saldo + gastado = 40 créditos", balance.availableHundredths + spent === 40 * HUNDREDTHS && balance.reservedHundredths === 0, balance),
      check("imagen+saldo: imágenes listas = capturas de chat_image", readyImages > 0 && readyImages === imageCaptures, { readyImages, imageCaptures }),
      check("imagen+saldo: sin reservas held", held === 0, { held }),
      check("imagen+saldo: reconcile ok", recon.ok, recon),
    ],
  };
}

async function main(): Promise<void> {
  const config = loadConfig();
  const reset = process.argv.includes("--reset");
  const db = await ensureLoadDatabase(config, reset);
  if (reset) await flushLoadRedis(config.redisUrl);
  await ensureLoadBucket(config);
  const agent = await startAgent(config, PORT);
  let worker: ManagedProcess | undefined;
  try {
    worker = await startWorker(config);
    const env: Env = { config, db, agent, worker };
    const chat = await chatScenario(env);
    const image = await imageScenario(env);
    const sameThread = await sameThreadScenario(env);
    const exhaustion = await creditExhaustionScenario(env);
    const imageExhaustion = await imageExhaustionScenario(env);
    const messageLimit = await messageLimitScenario(env);
    await sleep(500);
    const checks = [...chat.checks, ...image.checks, ...sameThread.checks, ...exhaustion.checks, ...imageExhaustion.checks, ...messageLimit.checks];
    saveResult("agent", {
      generatedAt: new Date().toISOString(),
      aiProvider: "fake",
      chat: chat.levels,
      image: image.levels,
      sameThread: { accepted: sameThread.accepted, conflicts: sameThread.conflicts },
      creditExhaustion: { http200: exhaustion.http200, chargedTurns: exhaustion.chargedTurns, topupWidgets: exhaustion.topupWidgets },
      imageExhaustion: { http200: imageExhaustion.http200, spentCredits: imageExhaustion.spentCredits, readyImages: imageExhaustion.readyImages },
      messageLimit: { accepted: messageLimit.accepted, limited: messageLimit.limited },
      checks,
    });
    if (checks.some((c) => !c.ok)) process.exitCode = 1;
  } finally {
    await worker?.stop();
    await agent.stop();
    await db.$client.end({ timeout: 5 });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
