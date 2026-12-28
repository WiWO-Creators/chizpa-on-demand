/**
 * Reconciliación de Lab (`lab-reconcile`) y vigilancia de saldo (`lab-balance-check`) contra
 * Postgres real: fuga, huérfano, diferencia de monto, sin diferencias, saldo bajo/ok y Lab
 * apagado. Se omite sin `TEST_DATABASE_URL`.
 */
import { type FakeLab, LabUnavailableError, type LabUsageLine, type LabUsagePage, startFakeLab } from "@chizpa/ai";
import { createDb, schema, type Database } from "@chizpa/db";
import { eq } from "drizzle-orm";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { checkLabBalance, labOpsConfig, type LabReport, reconcileLab, runLabBalanceCheck, runLabReconcile } from "./lab-reconcile";

const url = process.env.TEST_DATABASE_URL;
/** Reloj lejano: aísla las filas de estas pruebas de las de otras suites sobre la misma base. */
const NOW = new Date("2099-06-15T12:00:00.000Z");
const HOUR = 3_600_000;
const config = { ...labOpsConfig({}), windowHours: 24, graceMinutes: 60 };

/** Línea de uso de Lab cobrada `hoursAgo` horas antes de `NOW`. */
function usageLine(jobId: string, chargedMilli: number | null, hoursAgo = 5): LabUsageLine {
  return { jobId, externalRef: `asset-${jobId}`, model: "seedream-5.0", status: chargedMilli ? "succeeded" : "failed", reservedMilli: 1000, chargedMilli, releasedMilli: null, createdAt: new Date(NOW.getTime() - hoursAgo * HOUR).toISOString(), completedAt: null };
}

/** Cliente de uso que sirve las páginas dadas, una por llamada, enlazadas por cursor. */
function pagedUsage(pages: LabUsageLine[][]) {
  const calls: Array<{ cursor?: string; limit?: number }> = [];
  return {
    calls,
    usage: async (query: { cursor?: string; limit?: number } = {}): Promise<LabUsagePage> => {
      calls.push({ cursor: query.cursor, limit: query.limit });
      const index = query.cursor ? Number(query.cursor) : 0;
      return { data: pages[index] ?? [], nextCursor: index + 1 < pages.length ? String(index + 1) : null };
    },
  };
}

describe.skipIf(!url)("reconciliación y saldo de Lab", () => {
  let db: Database;
  let lab: FakeLab;
  const teamId = crypto.randomUUID();
  const reports: Array<{ message: string; context: Record<string, unknown> }> = [];
  const report: LabReport = async (error, context) => void reports.push({ message: error.message, context });
  const messages = () => reports.map((item) => item.message);

  /** Fila de `provider_costs` de Lab creada `hoursAgo` horas antes de `NOW`. */
  async function costRow(jobId: string, externalCostMilli: number | null, hoursAgo = 5, outcome: "succeeded" | "failed" = "succeeded") {
    await db.insert(schema.providerCosts).values({
      reservationId: outcome === "succeeded" ? crypto.randomUUID() : null,
      teamId,
      operation: "chat_image",
      provider: "lab",
      costMicros: 1,
      outcome,
      externalJobId: jobId,
      externalCostMilli,
      createdAt: new Date(NOW.getTime() - hoursAgo * HOUR),
    });
  }

  beforeAll(async () => {
    lab = await startFakeLab();
    db = createDb(url, { max: 3 });
  });

  afterAll(async () => {
    await lab.close();
    await db.delete(schema.providerCosts).where(eq(schema.providerCosts.teamId, teamId));
    await db.$client.end();
  });

  beforeEach(async () => {
    reports.length = 0;
    lab.reset();
    await db.delete(schema.providerCosts).where(eq(schema.providerCosts.teamId, teamId));
  });

  it("sin diferencias: los dos ledgers coinciden y no avisa", async () => {
    await costRow("job-1", 900);
    await costRow("job-2", 1200);
    const result = await reconcileLab(db, pagedUsage([[usageLine("job-1", 900), usageLine("job-2", 1200)]]), config, report, NOW);
    expect(result).toMatchObject({ leaks: [], orphans: [], mismatches: [], truncated: false, linesRead: 2 });
    expect(reports).toHaveLength(0);
  });

  it("fuga: Lab cobró un job que Chizpa no registró", async () => {
    await costRow("job-1", 900);
    const result = await reconcileLab(db, pagedUsage([[usageLine("job-1", 900), usageLine("job-fuga", 700)]]), config, report, NOW);
    expect(result.leaks).toEqual([{ jobId: "job-fuga", externalRef: "asset-job-fuga", chargedMilli: 700 }]);
    expect(result.orphans).toHaveLength(0);
    expect(messages()).toEqual(["Lab cobró jobs que Chizpa no registró (fuga)"]);
    expect(reports[0]?.context).toMatchObject({ source: "lab-reconcile", count: 1 });
  });

  it("huérfano: fila de Chizpa sin cobro en Lab (ausente o con cargo 0)", async () => {
    await costRow("job-1", 900);
    await costRow("job-ausente", 500);
    await costRow("job-sin-cargo", 500);
    const result = await reconcileLab(db, pagedUsage([[usageLine("job-1", 900), usageLine("job-sin-cargo", null)]]), config, report, NOW);
    expect(result.orphans.map((orphan) => orphan.jobId).sort()).toEqual(["job-ausente", "job-sin-cargo"]);
    expect(result.leaks).toHaveLength(0);
    expect(messages()).toEqual(["Chizpa registró costos de Lab que Lab no cobró (huérfano)"]);
  });

  it("diferencia de monto: respeta la tolerancia", async () => {
    await costRow("job-1", 900);
    await costRow("job-2", 1000);
    const lines = [usageLine("job-1", 1100), usageLine("job-2", 1005)];
    const strict = await reconcileLab(db, pagedUsage([lines]), config, report, NOW);
    expect(strict.mismatches.map((item) => [item.jobId, item.chargedMilli, item.recordedMilli])).toEqual([["job-1", 1100, 900], ["job-2", 1005, 1000]]);
    expect(messages()).toEqual(["El monto cobrado por Lab difiere del registrado en Chizpa"]);

    reports.length = 0;
    const tolerant = await reconcileLab(db, pagedUsage([lines]), { ...config, toleranceMilli: 10 }, report, NOW);
    expect(tolerant.mismatches.map((item) => item.jobId)).toEqual(["job-1"]);
  });

  it("no juzga lo reciente (en vuelo) ni lo anterior a la ventana", async () => {
    await costRow("job-vuelo", 800, 0.5);
    await costRow("job-viejo", 800, 30);
    const lines = [usageLine("job-vuelo", 800, 0.5), usageLine("job-viejo", 800, 30), usageLine("job-fuga-viejo", 800, 30), usageLine("job-fuga-vuelo", 800, 0.5)];
    const result = await reconcileLab(db, pagedUsage([lines]), config, report, NOW);
    expect(result).toMatchObject({ leaks: [], orphans: [], mismatches: [] });
    expect(reports).toHaveLength(0);
  });

  it("pagina por cursor y avisa si agota el tope de páginas sin juzgar huérfanos", async () => {
    await costRow("job-en-pagina-3", 900);
    const pages = [[usageLine("a", 100)], [usageLine("b", 100)], [usageLine("job-en-pagina-3", 900)]];
    const full = pagedUsage(pages);
    const complete = await reconcileLab(db, full, { ...config, pageSize: 1 }, report, NOW);
    expect(full.calls.map((call) => call.cursor)).toEqual([undefined, "1", "2"]);
    expect(full.calls[0]?.limit).toBe(1);
    expect(complete.truncated).toBe(false);
    expect(complete.leaks.map((leak) => leak.jobId)).toEqual(["a", "b"]);

    reports.length = 0;
    const cut = await reconcileLab(db, pagedUsage(pages), { ...config, maxPages: 2 }, report, NOW);
    expect(cut.truncated).toBe(true);
    expect(cut.orphans).toHaveLength(0);
    expect(messages()).toContain("Reconciliación de Lab incompleta: se agotó el tope de páginas de uso");
  });

  it("con filas fallida y exitosa del mismo job compara contra la exitosa", async () => {
    await costRow("job-1", 300, 5, "failed");
    await costRow("job-1", 900, 5, "succeeded");
    const result = await reconcileLab(db, pagedUsage([[usageLine("job-1", 900)]]), config, report, NOW);
    expect(result).toMatchObject({ leaks: [], orphans: [], mismatches: [] });
  });

  it("saldo bajo: alerta con el disponible y el umbral", async () => {
    const client = { balance: async () => ({ balanceMilli: 20_000, heldMilli: 5000, availableMilli: 15_000 }) };
    const result = await checkLabBalance(client, 50_000, report);
    expect(result).toEqual({ low: true, availableMilli: 15_000 });
    expect(messages()).toEqual(["Saldo de Lab bajo el umbral de alerta"]);
    expect(reports[0]?.context).toMatchObject({ availableMilli: 15_000, thresholdMilli: 50_000, source: "lab-balance-check" });
  });

  it("saldo ok o umbral 0: no alerta", async () => {
    const client = { balance: async () => ({ balanceMilli: 90_000, heldMilli: 0, availableMilli: 90_000 }) };
    expect(await checkLabBalance(client, 50_000, report)).toEqual({ low: false, availableMilli: 90_000 });
    expect(await checkLabBalance(client, 90_001, report)).toMatchObject({ low: true });
    reports.length = 0;
    expect(await checkLabBalance({ balance: async () => ({ balanceMilli: 0, heldMilli: 0, availableMilli: 0 }) }, 0, report)).toMatchObject({ low: false });
    expect(reports).toHaveLength(0);
  });

  describe("tareas del worker", () => {
    const deps = { db: undefined as unknown as Database, log: pino({ level: "silent" }) };
    beforeAll(() => {
      deps.db = db;
    });
    const active = () => ({ IMAGE_MODEL: "lab:seedream-5.0", LAB_API_URL: lab.url, LAB_API_KEY: "lab_live_clave_de_prueba", LAB_MAX_RETRIES: "0" });

    it("Lab apagado: no consulta nada ni avisa (sin IMAGE_MODEL lab, sin URL o sin clave)", async () => {
      expect(await runLabReconcile(deps, {}, NOW, report)).toBe(0);
      expect(await runLabBalanceCheck(deps, {}, report)).toBe(0);
      expect(await runLabBalanceCheck(deps, { ...active(), IMAGE_MODEL: "xai:grok-imagine-image" }, report)).toBe(0);
      expect(await runLabBalanceCheck(deps, { ...active(), LAB_API_KEY: "" }, report)).toBe(0);
      expect(await runLabReconcile(deps, { ...active(), LAB_API_URL: "" }, NOW, report)).toBe(0);
      expect(lab.requests).toHaveLength(0);
      expect(reports).toHaveLength(0);
    });

    it("Lab activo: consulta el saldo real del servidor y alerta según el umbral por env", async () => {
      expect(await runLabBalanceCheck(deps, { ...active(), LAB_BALANCE_ALERT_MILLI: "60000" }, report)).toBe(1);
      expect(reports[0]?.context).toMatchObject({ availableMilli: 49_000, thresholdMilli: 60_000 });
      reports.length = 0;
      expect(await runLabBalanceCheck(deps, { ...active(), LAB_BALANCE_ALERT_MILLI: "40000" }, report)).toBe(0);
      expect(reports).toHaveLength(0);
      expect(lab.calls("GET", "/balance")).toHaveLength(2);
    });

    it("Lab caído: las tareas fallan con LabUnavailableError (la cola las reporta), no reportan falsos hallazgos ni tocan la base", async () => {
      const down = { ...active(), LAB_API_URL: "http://127.0.0.1:1/api/v1/partner", LAB_RETRY_BASE_MS: "1" };
      await costRow("job-down", 900);
      await expect(runLabBalanceCheck(deps, down, report)).rejects.toBeInstanceOf(LabUnavailableError);
      await expect(runLabReconcile(deps, down, NOW, report)).rejects.toBeInstanceOf(LabUnavailableError);
      expect(reports).toHaveLength(0);
      expect(await db.select().from(schema.providerCosts).where(eq(schema.providerCosts.teamId, teamId))).toHaveLength(1);
    });

    it("Lab activo: la reconciliación lee /usage del servidor y no encuentra diferencias con la base vacía", async () => {
      expect(await runLabReconcile(deps, active(), NOW, report)).toBe(0);
      expect(lab.calls("GET", "/usage")).toHaveLength(1);
      expect(reports).toHaveLength(0);
    });
  });

  it("la configuración usa defaults documentados y descarta valores inválidos", () => {
    expect(labOpsConfig({})).toMatchObject({ windowHours: 48, graceMinutes: 60, pageSize: 200, maxPages: 50, toleranceMilli: 0, balanceAlertMilli: 500_000 });
    expect(labOpsConfig({ LAB_BALANCE_ALERT_MILLI: "-5", LAB_RECONCILE_WINDOW_HOURS: "abc", LAB_RECONCILE_TOLERANCE_MILLI: "3" })).toMatchObject({ balanceAlertMilli: 500_000, windowHours: 48, toleranceMilli: 3 });
  });
});
