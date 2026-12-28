import { describe, expect, it, vi } from "vitest";
import type { Database } from "@chizpa/db";
import { buildAlertPayload, sendAlert } from "./alerts";
import { configFromEnv } from "./config";
import { createObservability } from "./instance";
import type { ErrorRecord, ErrorStore, UpsertResult } from "./store";

const config = { ...configFromEnv("worker", { OBSERVABILITY_RATE_LIMIT_MS: "1000" }), alertWebhookUrl: "https://hooks.example/alert", release: "abc123" };

/** Store en memoria con el mismo contrato que el de Postgres. */
function memoryStore(initial: Record<string, "open" | "resolved" | "ignored"> = {}) {
  const groups = new Map<string, { status: string; count: number }>(Object.entries(initial).map(([k, status]) => [k, { status, count: 1 }]));
  const writes: ErrorRecord[] = [];
  const store: ErrorStore = {
    async upsertError(record): Promise<UpsertResult> {
      writes.push(record);
      const key = `${record.app}:${record.fingerprint}`;
      const prev = groups.get(key);
      const count = (prev?.count ?? 0) + record.occurrences;
      groups.set(key, { status: prev?.status === "resolved" ? "open" : (prev?.status ?? "open"), count });
      return { isNew: !prev, reopened: prev?.status === "resolved", count };
    },
  };
  return { store, writes, groups };
}

/** Error con stack fijo: el stack real depende de dónde corre el runner de pruebas. */
function failure(message: string, name = "Error"): Error {
  const error = new Error(message);
  error.name = name;
  error.stack = `${name}: ${message}\n    at handler (/srv/app/src/handler.ts:10:5)\n    at run (/srv/app/src/run.ts:20:1)`;
  return error;
}

const okFetch = () => vi.fn(async () => new Response("ok", { status: 200 }));
const db = {} as Database;

describe("captureError", () => {
  it("guarda el error con contexto redactado y release", async () => {
    const { store, writes } = memoryStore();
    const obs = createObservability({ db, config, store, fetch: okFetch() });
    await obs.captureError(failure("falló el post 12"), { queue: "image", token: "secreto", jobId: "5" });
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ app: "worker", release: "abc123", occurrences: 1, context: { queue: "image", token: "[redacted]", jobId: "5" } });
  });

  it("avisa por webhook con un fingerprint nuevo y no con uno repetido", async () => {
    const { store } = memoryStore();
    const fetchMock = okFetch();
    let clock = 0;
    const obs = createObservability({ db, config, store, fetch: fetchMock, now: () => clock });
    await obs.captureError(failure("fallo 1"));
    clock += 5_000;
    await obs.captureError(failure("fallo 2"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body).toMatchObject({ kind: "new", app: "worker" });
  });

  it("guarda los errores de navegador pero no avisa por webhook salvo que se active", async () => {
    const quiet = memoryStore();
    const quietFetch = okFetch();
    await createObservability({ db, config, store: quiet.store, fetch: quietFetch }).captureError(failure("boom navegador"), { app: "browser" });
    expect(quiet.writes[0]).toMatchObject({ app: "browser" });
    expect(quietFetch).not.toHaveBeenCalled();

    const loud = memoryStore();
    const loudFetch = okFetch();
    const loudConfig = { ...config, alertBrowserErrors: true };
    await createObservability({ db, config: loudConfig, store: loud.store, fetch: loudFetch }).captureError(failure("boom navegador"), { app: "browser" });
    expect(loudFetch).toHaveBeenCalledTimes(1);
  });

  it("avisa cuando reaparece un grupo resuelto", async () => {
    const { store, groups } = memoryStore();
    const fetchMock = okFetch();
    let clock = 0;
    const obs = createObservability({ db, config, store, fetch: fetchMock, now: () => clock });
    await obs.captureError(failure("fallo"));
    const key = [...groups.keys()][0]!;
    groups.get(key)!.status = "resolved";
    clock += 5_000;
    await obs.captureError(failure("fallo"));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body as string).kind).toBe("reopened");
    expect(groups.get(key)!.status).toBe("open");
  });

  it("aplica rate-limit por fingerprint y suma lo omitido en la siguiente escritura", async () => {
    const { store, writes } = memoryStore();
    let clock = 0;
    const obs = createObservability({ db, config, store, fetch: okFetch(), now: () => clock });
    for (let i = 0; i < 4; i++) await obs.captureError(failure("mismo fallo"));
    expect(writes).toHaveLength(1);
    clock += 2_000;
    await obs.captureError(failure("mismo fallo"));
    expect(writes).toHaveLength(2);
    expect(writes[1]!.occurrences).toBe(4);
  });

  it("nunca lanza si la base falla y deja el error en el logger", async () => {
    const logger = { error: vi.fn(), warn: vi.fn() };
    const store: ErrorStore = { upsertError: async () => { throw failure("db caída"); } };
    const obs = createObservability({ db, config, store, logger, fetch: okFetch() });
    await expect(obs.captureError(failure("fallo"))).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalled();
  });

  it("no queda colgado si la base no responde", async () => {
    const logger = { error: vi.fn() };
    const store: ErrorStore = { upsertError: () => new Promise(() => {}) };
    const obs = createObservability({ db, config: { ...config, dbTimeoutMs: 20 }, store, logger });
    await expect(obs.captureError(failure("fallo"))).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalled();
  });

  it("respeta el override de app y acepta valores no Error", async () => {
    const { store, writes } = memoryStore();
    const obs = createObservability({ db, config, store, fetch: okFetch() });
    await obs.captureError("texto", { app: "app", source: "client" });
    expect(writes[0]).toMatchObject({ app: "app", name: "Error", message: "texto", context: { source: "client" } });
  });

  it("desactivada solo escribe en el logger", async () => {
    const { store, writes } = memoryStore();
    const logger = { error: vi.fn() };
    const obs = createObservability({ db, config: { ...config, enabled: false }, store, logger });
    await obs.captureError(failure("x"));
    expect(writes).toHaveLength(0);
    expect(logger.error).toHaveBeenCalled();
  });
});

describe("track", () => {
  it("descarta nombres inválidos sin tocar la base", async () => {
    const insert = vi.fn();
    const obs = createObservability({ db: { insert } as unknown as Database, config, logger: { error: vi.fn(), warn: vi.fn() } });
    await obs.track("Nombre Malo");
    expect(insert).not.toHaveBeenCalled();
  });

  it("inserta el evento válido y no lanza si la base falla", async () => {
    const values = vi.fn().mockResolvedValue(undefined);
    const obs = createObservability({ db: { insert: () => ({ values }) } as unknown as Database, config });
    await obs.track("signup", { plan: "free" }, { userId: "u1" });
    expect(values).toHaveBeenCalledWith(expect.objectContaining({ name: "signup", userId: "u1" }));
    const failing = createObservability({ db: { insert: () => ({ values: () => Promise.reject(failure("db")) }) } as unknown as Database, config, logger: { error: vi.fn(), warn: vi.fn() } });
    await expect(failing.track("signup")).resolves.toBeUndefined();
  });
});

describe("isFeatureEnabled", () => {
  /** Base falsa que responde la consulta de un flag y cuenta las lecturas. */
  function flagDb(row: object | undefined, calls: { n: number }) {
    return { select: () => ({ from: () => ({ where: () => ({ limit: async () => { calls.n += 1; return row ? [row] : []; } }) }) }) } as unknown as Database;
  }

  it("evalúa y cachea la lectura", async () => {
    const calls = { n: 0 };
    let clock = 0;
    const obs = createObservability({ db: flagDb({ enabled: true, rolloutPercent: 100, teamsAllowlist: [] }, calls), config, now: () => clock });
    expect(await obs.isFeatureEnabled("f", { userId: "u" })).toBe(true);
    expect(await obs.isFeatureEnabled("f", { userId: "u" })).toBe(true);
    expect(calls.n).toBe(1);
    clock += config.flagCacheMs + 1;
    await obs.isFeatureEnabled("f", { userId: "u" });
    expect(calls.n).toBe(2);
  });

  it("flag inexistente es false; si la base falla usa el fallback", async () => {
    const obs = createObservability({ db: flagDb(undefined, { n: 0 }), config });
    expect(await obs.isFeatureEnabled("nada", { userId: "u" })).toBe(false);
    const broken = createObservability({ db: { select: () => { throw failure("db"); } } as unknown as Database, config, logger: { error: vi.fn(), warn: vi.fn() } });
    expect(await broken.isFeatureEnabled("f", {}, true)).toBe(true);
  });
});

describe("alertas y config", () => {
  it("sendAlert no hace nada sin URL y no lanza si el webhook falla", async () => {
    const alert = { kind: "new" as const, app: "app" as const, fingerprint: "f", name: "Error", message: "m", release: undefined, environment: "test", count: 1, url: undefined };
    const spy = vi.fn();
    expect(await sendAlert(alert, { webhookUrl: undefined, timeoutMs: 100, fetch: spy as unknown as typeof fetch })).toBe(false);
    expect(spy).not.toHaveBeenCalled();
    const failing = vi.fn().mockRejectedValue(failure("red"));
    expect(await sendAlert(alert, { webhookUrl: "https://x", timeoutMs: 100, fetch: failing as unknown as typeof fetch })).toBe(false);
    expect(buildAlertPayload(alert).text).toContain("Error nuevo");
  });

  it("configFromEnv toma release y valores por defecto del entorno", () => {
    expect(configFromEnv("app", { VERCEL_GIT_COMMIT_SHA: "sha1" }).release).toBe("sha1");
    expect(configFromEnv("app", { GIT_SHA: "sha2" }).release).toBe("sha2");
    const c = configFromEnv("agent", { OBSERVABILITY_ALERT_TIMEOUT_MS: "nope", OBSERVABILITY_ALERT_WEBHOOK_URL: " " });
    expect(c).toMatchObject({ alertTimeoutMs: 3_000, alertWebhookUrl: undefined, enabled: true, redactEmail: true, alertBrowserErrors: false });
    expect(configFromEnv("app", { OBSERVABILITY_ALERT_BROWSER: "true" }).alertBrowserErrors).toBe(true);
  });
});
