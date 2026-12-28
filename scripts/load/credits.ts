/**
 * Concurrencia del ledger de créditos contra Postgres real: ninguna carrera
 * puede gastar de más ni dos veces. Sin procesos hijos ni proveedores.
 * Uso: `npx tsx scripts/load/credits.ts [--reset]` desde la raíz del repo.
 */
import { balanceOf, capture, reconcile, release, reserve } from "@chizpa/credits";
import { type Database, schema } from "@chizpa/db";
import { AppError } from "@chizpa/shared";
import { eq } from "drizzle-orm";
import { loadConfig } from "./lib/config";
import { createTeam, ensureLoadDatabase } from "./lib/fixtures";
import { check, saveResult, summarize } from "./lib/stats";

const OPERATION = "chat_message";
const HUNDREDTHS = 100;

type Outcome = { ok: true; id: string } | { ok: false; code: string };

/** Ejecuta una reserva y normaliza el resultado. */
async function tryReserve(db: Database, teamId: string, ref: string): Promise<Outcome> {
  try {
    return { ok: true, id: (await reserve(db, { teamId, operation: OPERATION, ref })).id };
  } catch (error) {
    return { ok: false, code: error instanceof AppError ? error.code : String(error) };
  }
}

/** Resultado normalizado de una captura o liberación. */
async function settle(action: () => Promise<unknown>): Promise<string> {
  try {
    await action();
    return "ok";
  } catch (error) {
    return error instanceof AppError ? error.code : String(error);
  }
}

/** 200 reservas simultáneas con la misma `ref` deben crear una sola reserva. */
async function sameRefReserve(db: Database) {
  const team = await createTeam(db, 50);
  const outcomes = await Promise.all(Array.from({ length: 200 }, () => tryReserve(db, team.teamId, "turn:misma-ref")));
  const ids = new Set(outcomes.flatMap((o) => (o.ok ? [o.id] : [])));
  const balance = await balanceOf(db, team.teamId);
  const recon = await reconcile(db, team.teamId);
  return [
    check("200 reservas con la misma ref -> 1 sola reserva", ids.size === 1 && outcomes.every((o) => o.ok), { distinctReservations: ids.size }),
    check("el saldo se descontó una sola vez", balance.availableHundredths === 49 * HUNDREDTHS && balance.reservedHundredths === HUNDREDTHS, balance),
    check("reconcile ok", recon.ok, recon),
  ];
}

/** 100 reservas distintas con saldo para 40: exactamente 40 pasan. */
async function oversubscribedReserve(db: Database) {
  const team = await createTeam(db, 40);
  const outcomes = await Promise.all(Array.from({ length: 100 }, (_, i) => tryReserve(db, team.teamId, `turn:over-${i}`)));
  const accepted = outcomes.filter((o) => o.ok);
  const rejected = outcomes.filter((o) => !o.ok && o.code === "CREDITS_INSUFFICIENT");
  const balance = await balanceOf(db, team.teamId);
  const recon = await reconcile(db, team.teamId);
  const checks = [
    check("100 reservas con saldo para 40 -> 40 aceptadas", accepted.length === 40, { accepted: accepted.length }),
    check("las otras 60 fallan con CREDITS_INSUFFICIENT", rejected.length === 60, { rejected: rejected.length }),
    check("saldo disponible 0 y reservado 40", balance.availableHundredths === 0 && balance.reservedHundredths === 40 * HUNDREDTHS, balance),
    check("reconcile ok", recon.ok, recon),
  ];
  // Sobre esas 40 reservas: capturas repetidas y carreras captura/liberación.
  const ids = accepted.flatMap((o) => (o.ok ? [o.id] : []));
  const captures = await Promise.all(ids.flatMap((id) => Array.from({ length: 5 }, () => settle(() => capture(db, id)))));
  const after = await balanceOf(db, team.teamId);
  const recon2 = await reconcile(db, team.teamId);
  checks.push(
    check("200 capturas (5 por reserva) -> sin errores", captures.every((c) => c === "ok"), { distinct: [...new Set(captures)] }),
    check("capturas repetidas descuentan una vez: disponible 0 y reservado 0", after.availableHundredths === 0 && after.reservedHundredths === 0, after),
    check("reconcile ok tras capturar", recon2.ok, recon2),
  );
  return checks;
}

/** Carrera captura vs liberación sobre la misma reserva: gana una sola. */
async function captureReleaseRace(db: Database) {
  const team = await createTeam(db, 30);
  const reservations = await Promise.all(Array.from({ length: 30 }, (_, i) => tryReserve(db, team.teamId, `turn:race-${i}`)));
  const ids = reservations.flatMap((o) => (o.ok ? [o.id] : []));
  const results = await Promise.all(ids.flatMap((id) => [settle(() => capture(db, id)), settle(() => release(db, id))]));
  const states = await db.select({ status: schema.creditReservations.status }).from(schema.creditReservations).where(eq(schema.creditReservations.teamId, team.teamId));
  const captured = states.filter((s) => s.status === "captured").length;
  const released = states.filter((s) => s.status === "released").length;
  const balance = await balanceOf(db, team.teamId);
  const recon = await reconcile(db, team.teamId);
  const conflicts = results.filter((r) => r === "CONFLICT").length;
  return [
    check("60 llamadas (captura+liberación por reserva): un ganador por reserva", captured + released === 30 && conflicts === 30, { captured, released, conflicts }),
    check("saldo = créditos de las liberadas, sin reservado colgado", balance.availableHundredths === released * HUNDREDTHS && balance.reservedHundredths === 0, balance),
    check("reconcile ok", recon.ok, recon),
  ];
}

/** Rendimiento de reserva+captura: un equipo caliente frente a varios equipos. */
async function ledgerThroughput(db: Database) {
  const runCase = async (teamsCount: number, workers: number, opsPerTeam: number) => {
    const teams = await Promise.all(Array.from({ length: teamsCount }, () => createTeam(db, opsPerTeam + 10)));
    const latencies: number[] = [];
    // Intercalado entre equipos: si no, los workers chocarían todos con el mismo equipo.
    const queue = Array.from({ length: opsPerTeam }, (_, i) => teams.map((t) => ({ teamId: t.teamId, ref: `turn:${t.teamId}:${i}` }))).flat();
    const t0 = performance.now();
    await Promise.all(
      Array.from({ length: workers }, async () => {
        for (let job = queue.shift(); job; job = queue.shift()) {
          const start = performance.now();
          const reservation = await reserve(db, { teamId: job.teamId, operation: OPERATION, ref: job.ref });
          await capture(db, reservation.id);
          latencies.push(performance.now() - start);
        }
      }),
    );
    const seconds = (performance.now() - t0) / 1000;
    const recon = await Promise.all(teams.map((t) => reconcile(db, t.teamId)));
    return { teams: teamsCount, workers, cycles: latencies.length, cyclesPerSecond: Math.round(latencies.length / seconds), latencyMs: summarize(latencies), reconcileOk: recon.every((r) => r.ok) };
  };
  const hot = await runCase(1, 20, 600);
  const spread = await runCase(10, 20, 100);
  console.log("ledger 1 equipo / 20 workers:", JSON.stringify(hot));
  console.log("ledger 10 equipos / 20 workers:", JSON.stringify(spread));
  return { hot, spread, checks: [check("reconcile ok en ambos casos", hot.reconcileOk && spread.reconcileOk)] };
}

async function main(): Promise<void> {
  const config = loadConfig();
  const db = await ensureLoadDatabase(config, process.argv.includes("--reset"));
  try {
    const checks = [...(await sameRefReserve(db)), ...(await oversubscribedReserve(db)), ...(await captureReleaseRace(db))];
    const throughput = await ledgerThroughput(db);
    checks.push(...throughput.checks);
    saveResult("credits", { generatedAt: new Date().toISOString(), checks, throughput: { hot: throughput.hot, spread: throughput.spread } });
    if (checks.some((c) => !c.ok)) process.exitCode = 1;
  } finally {
    await db.$client.end({ timeout: 5 });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
