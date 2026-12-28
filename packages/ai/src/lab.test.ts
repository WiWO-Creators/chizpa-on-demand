import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { FAKE_LAB_PNG, type FakeLab, startFakeLab } from "./fake-lab";
import {
  createLabClient,
  generateLabImages,
  LabError,
  LabInsufficientBalanceError,
  LabJobFailedError,
  LabModelNotFoundError,
  LabPriceGuardError,
  LabRateLimitedError,
  LabTimeoutError,
  LabUnavailableError,
  LabValidationError,
  resetLabModelsCache,
  resolveLabCreditUsd,
  labCatalogCreditUsd,
  labConfig,
  labCostMicros,
  labCreditUsd,
  labIdempotencyKey,
  labMaxPriceMilli,
  labPricing,
  type LabConfig,
} from "./lab";

const API_KEY = "lab_live_clave_de_prueba_123456";
const REQUEST = { model: "seedream-5.0", prompt: "un gato", count: 1 };
const ONE = { maxJobAttempts: 1 };

let lab: FakeLab;

/** Configuración con tiempos mínimos para que las pruebas sean rápidas. */
const config = (overrides: Partial<LabConfig> = {}): LabConfig => ({
  ...labConfig({ LAB_API_URL: lab.url, LAB_API_KEY: API_KEY }),
  requestTimeoutMs: 2_000,
  jobTimeoutMs: 2_000,
  pollMs: 5,
  pollMaxMs: 10,
  retryBaseMs: 5,
  retryMaxMs: 1_000,
  ...overrides,
});

const clientWith = (overrides: Partial<LabConfig> = {}) => createLabClient(config(overrides));
const headerOf = (request: { headers: Record<string, string | string[] | undefined> }, name: string) => request.headers[name];

beforeAll(async () => {
  lab = await startFakeLab();
});
afterAll(() => lab.close());
beforeEach(() => {
  lab.reset();
  resetLabModelsCache();
});

describe("configuración", () => {
  it("exige URL y clave, y solo acepta https (o http local)", () => {
    expect(() => labConfig({})).toThrow(/LAB_API_URL y LAB_API_KEY/);
    expect(() => labConfig({ LAB_API_URL: "https://x.test/api" })).toThrow(/LAB_API_KEY/);
    expect(() => labConfig({ LAB_API_URL: "http://lab.example.test/api", LAB_API_KEY: "k" })).toThrow(/https/);
    expect(() => labConfig({ LAB_API_URL: "no es url", LAB_API_KEY: "k" })).toThrow(/URL válida/);
    expect(labConfig({ LAB_API_URL: "http://localhost:9/api/", LAB_API_KEY: "k" }).baseUrl).toBe("http://localhost:9/api");
  });

  it("usa valores por defecto y lee los ajustes del entorno", () => {
    const base = labConfig({ LAB_API_URL: "https://lab.test/api/v1/partner", LAB_API_KEY: " k " });
    expect(base).toMatchObject({ apiKey: "k", requestTimeoutMs: 30_000, jobTimeoutMs: 300_000, maxRetries: 3, maxJobAttempts: 1, modelsTtlMs: 300_000, allowedHosts: ["lab.test"] });
    expect(labConfig({ LAB_API_URL: "https://lab.test/x", LAB_API_KEY: "k", LAB_MODELS_TTL_SECONDS: "0" }).modelsTtlMs).toBe(0);
    const custom = labConfig({ LAB_API_URL: "https://lab.test/x", LAB_API_KEY: "k", LAB_JOB_TIMEOUT_MS: "9000", LAB_MAX_RETRIES: "0", LAB_ALLOWED_HOSTS: "Cdn.Lab.test, ,files.test", LAB_MAX_JOB_ATTEMPTS: "0", LAB_POLL_MS: "-4" });
    expect(custom).toMatchObject({ jobTimeoutMs: 9000, maxRetries: 0, maxJobAttempts: 1, pollMs: 1000, allowedHosts: ["lab.test", "cdn.lab.test", "files.test"] });
  });
});

describe("guardia de margen", () => {
  it("el precio máximo sale del precio al usuario, el margen y los créditos de Lab", () => {
    const pricing = labPricing({});
    expect(pricing).toEqual({ creditUsd: 0.00875, creditUsdByModel: {}, chizpaCreditUsd: 0.25, minMargin: 0.3 });
    // 8 créditos × 0,25 USD = 2 USD → /1,3 = 1,538 USD → /0,00875 = 175,8 créditos de Lab
    expect(labMaxPriceMilli(800, pricing, 0.00875)).toBe(175_824);
    expect(labMaxPriceMilli(0, pricing, 0.00875)).toBe(0);
    expect(labMaxPriceMilli(800, labPricing({ LAB_MIN_MARGIN: "0" }), 0.00875)).toBe(228_571);
  });

  it("convierte el cobro de Lab en millonésimas de dólar", () => {
    expect(labCostMicros(1000, 0.00875)).toBe(8750);
    expect(labCostMicros(0, 0.00875)).toBe(0);
  });

  it("LAB_CREDIT_USD_BY_MODEL sobrescribe el USD por crédito de un modelo y el máximo se recalcula", () => {
    const pricing = labPricing({ LAB_CREDIT_USD_BY_MODEL: '{"flux-2":0.0175}' });
    expect(labCreditUsd(pricing, "flux-2")).toBe(0.0175);
    expect(labCreditUsd(pricing, "seedream-5.0")).toBe(0.00875);
    expect(labCreditUsd(pricing, null)).toBe(0.00875);
    // El doble de USD por crédito deja la mitad de créditos de Lab para el mismo precio al usuario.
    expect(labMaxPriceMilli(800, pricing, labCreditUsd(pricing, "flux-2"))).toBe(87_912);
    expect(labMaxPriceMilli(800, pricing, labCreditUsd(pricing, "seedream-5.0"))).toBe(175_824);
  });

  it("el USD por crédito sale del catálogo de Lab (priceUsd ÷ créditos), no de LAB_CREDIT_USD", () => {
    const pricing = labPricing({});
    expect(labCatalogCreditUsd({ priceMilli: 4000, priceUsd: 0.035 })).toBeCloseTo(0.00875, 10);
    expect(labCatalogCreditUsd({ priceMilli: 4000, priceUsd: 0.07 })).toBeCloseTo(0.0175, 10);
    expect(labCreditUsd(pricing, "flux-2", { priceMilli: 4000, priceUsd: 0.07 })).toBeCloseTo(0.0175, 10);
    // Lab viejo (sin priceUsd) o datos inservibles: cae a LAB_CREDIT_USD.
    expect(labCatalogCreditUsd({ priceMilli: 4000 })).toBeUndefined();
    expect(labCatalogCreditUsd({ priceMilli: 0, priceUsd: 0.035 })).toBeUndefined();
    expect(labCatalogCreditUsd({ priceMilli: 4000, priceUsd: 0 })).toBeUndefined();
    expect(labCatalogCreditUsd(undefined)).toBeUndefined();
    expect(labCreditUsd(labPricing({ LAB_CREDIT_USD: "0.01" }), "flux-2", { priceMilli: 4000 })).toBe(0.01);
    // El override explícito por modelo manda sobre el catálogo.
    const forced = labPricing({ LAB_CREDIT_USD_BY_MODEL: '{"flux-2":0.02}' });
    expect(labCreditUsd(forced, "flux-2", { priceMilli: 4000, priceUsd: 0.07 })).toBe(0.02);
  });

  it("resolveLabCreditUsd consulta el catálogo del Lab, respeta el override y cae al general si Lab no responde", async () => {
    const env = { LAB_API_URL: lab.url, LAB_API_KEY: API_KEY };
    const saved = { ...process.env };
    Object.assign(process.env, env);
    try {
      lab.extraModels["flux-2"] = 3000;
      lab.modelCreditUsd["flux-2"] = 0.0175;
      const pricing = labPricing({});
      expect(await resolveLabCreditUsd(pricing, "seedream-5.0")).toBeCloseTo(0.00875, 10);
      expect(await resolveLabCreditUsd(pricing, "flux-2")).toBeCloseTo(0.0175, 10);
      expect(await resolveLabCreditUsd(labPricing({ LAB_CREDIT_USD_BY_MODEL: '{"flux-2":0.03}' }), "flux-2")).toBe(0.03);
      expect(await resolveLabCreditUsd(pricing, null)).toBe(0.00875);
      // Lab viejo: el catálogo no trae priceUsd.
      resetLabModelsCache();
      lab.creditUsd = null;
      delete lab.modelCreditUsd["flux-2"];
      expect(await resolveLabCreditUsd(labPricing({ LAB_CREDIT_USD: "0.012" }), "seedream-5.0")).toBe(0.012);
      // Modelo ausente del catálogo: respaldo, sin fallar.
      expect(await resolveLabCreditUsd(pricing, "no-existe")).toBe(0.00875);
    } finally {
      process.env = saved;
    }
  });

  it("LAB_CREDIT_USD_BY_MODEL inválida falla con un mensaje claro", () => {
    for (const bad of ["no json", "[1]", '{"a":0}', '{"a":"x"}', '{"a":-1}']) {
      expect(() => labPricing({ LAB_CREDIT_USD_BY_MODEL: bad })).toThrow(/LAB_CREDIT_USD_BY_MODEL/);
    }
    expect(labPricing({ LAB_CREDIT_USD_BY_MODEL: "  " }).creditUsdByModel).toEqual({});
  });
});

describe("cliente: caminos de éxito", () => {
  it("consulta modelos, cotización, saldo y uso con la clave en Authorization", async () => {
    const client = clientWith();
    expect((await client.models()).models[0]?.model).toBe("seedream-5.0");
    expect((await client.models()).models[0]).toMatchObject({ priceMilli: 1000, priceUsd: 0.00875 });
    expect((await client.models()).creditUsd).toBe(0.00875);
    expect((await client.quote({ model: "seedream-5.0", count: 2 })).priceMilli).toBe(2000);
    expect(await client.quote({ model: "seedream-5.0", count: 2 })).toMatchObject({ unitPriceUsd: 0.00875, priceUsd: 0.0175, creditUsd: 0.00875 });
    expect((await client.balance()).availableMilli).toBe(49_000);
    expect((await client.usage({ from: "2026-12-01", limit: 5 })).data).toEqual([]);
    const quote = lab.calls("POST", "/quote")[0]!;
    expect(quote.body).toEqual({ model: "seedream-5.0", type: "image", params: { count: 2 } });
    expect(lab.calls("GET", "/usage")[0]!.path).toContain("from=2026-12-01&limit=5");
    for (const request of lab.requests) expect(headerOf(request, "authorization")).toBe(`Bearer ${API_KEY}`);
  });

  it("genera una imagen: llave derivada de la reserva, polling y descarga sin la clave", async () => {
    lab.jobScripts.push({ runningPolls: 2, chargedMilli: 900 });
    const result = await generateLabImages(clientWith(), { ...REQUEST, idempotencyKey: "reserva-1", externalRef: "asset-1" }, ONE);
    expect(result).toMatchObject({ jobId: "job_1", chargedMilli: 900, reservedMilli: 1000 });
    expect(Buffer.from(result.images[0]!.bytes)).toEqual(FAKE_LAB_PNG);
    expect(result.images[0]!.mime).toBe("image/png");
    const post = lab.calls("POST", "/images")[0]!;
    expect(headerOf(post, "idempotency-key")).toBe("chizpa:reserva-1:s0");
    expect(post.body).toMatchObject({ externalRef: "asset-1", count: 1 });
    expect(lab.calls("GET", "/jobs/job_1")).toHaveLength(2);
    const file = lab.calls("GET", "/files/")[0]!;
    expect(headerOf(file, "authorization")).toBeUndefined();
  });

  it("la llave de idempotencia es válida para Lab aunque la reserva traiga caracteres raros", () => {
    const key = labIdempotencyKey("res/ id con espacios ".repeat(20), 3);
    expect(key).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
    expect(key.endsWith(":s3")).toBe(true);
  });
});

describe("cliente: errores", () => {
  it("402 saldo insuficiente: error tipado, sin reintentos", async () => {
    lab.imageFailures.push({ status: 402, body: { code: "insufficient_balance", detail: "Sin saldo", requiredMilli: 1000, availableMilli: 10 } });
    const error = await generateLabImages(clientWith(), { ...REQUEST, idempotencyKey: "r402" }, ONE).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LabInsufficientBalanceError);
    expect(error).toMatchObject({ status: 402, code: "insufficient_balance", requiredMilli: 1000, availableMilli: 10, retryable: false });
    expect(lab.calls("POST", "/images")).toHaveLength(1);
  });

  it("400 de validación: detalla los campos y no se reintenta", async () => {
    lab.imageFailures.push({ status: 400, body: { code: "invalid_request", detail: "Pedido inválido", errors: [{ field: "prompt", message: "vacío" }] } });
    const error = await generateLabImages(clientWith(), { ...REQUEST, idempotencyKey: "r400" }, ONE).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LabValidationError);
    expect((error as LabValidationError).fields).toEqual([{ field: "prompt", message: "vacío" }]);
    expect(lab.calls("POST", "/images")).toHaveLength(1);
  });

  it("5xx: reintenta con la MISMA Idempotency-Key y crea un solo job", async () => {
    lab.imageFailures.push({ status: 503 }, { status: 502 });
    const result = await generateLabImages(clientWith(), { ...REQUEST, idempotencyKey: "r5xx" }, ONE);
    expect(result.jobId).toBe("job_1");
    const posts = lab.calls("POST", "/images");
    expect(posts).toHaveLength(3);
    expect(new Set(posts.map((post) => headerOf(post, "idempotency-key")))).toEqual(new Set(["chizpa:r5xx:s0"]));
    expect(lab.createdJobs()).toBe(1);
  });

  it("5xx persistente: agota los reintentos y lanza LabUnavailableError definitivo (aún no hay job)", async () => {
    lab.imageFailures.push({ status: 500 }, { status: 500 }, { status: 500 });
    const error = await generateLabImages(clientWith({ maxRetries: 2 }), { ...REQUEST, idempotencyKey: "r5xx-fin" }, ONE).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LabUnavailableError);
    expect(error).toMatchObject({ status: 500, retryable: false });
    expect(lab.calls("POST", "/images")).toHaveLength(3);
    expect(lab.createdJobs()).toBe(0);
  });

  it("503 persistente: también es LabUnavailableError", async () => {
    lab.imageFailures.push({ status: 503 }, { status: 503 });
    const error = await generateLabImages(clientWith({ maxRetries: 1 }), { ...REQUEST, idempotencyKey: "r503" }, ONE).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LabUnavailableError);
    expect(error).toMatchObject({ status: 503, retryable: false });
  });

  it("conexión rechazada: LabUnavailableError con código network_error, tras los reintentos", async () => {
    const down = clientWith({ baseUrl: "http://127.0.0.1:1/api/v1/partner", maxRetries: 1, retryBaseMs: 1 });
    const error = await generateLabImages(down, { ...REQUEST, idempotencyKey: "rdown" }, ONE).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LabUnavailableError);
    expect(error).toMatchObject({ code: "network_error", retryable: false });
  });

  it("Lab caído con el job ya creado: LabUnavailableError reintentable (recuperar el mismo job)", async () => {
    lab.jobScripts.push({ runningPolls: 1 });
    const created = await clientWith({ maxRetries: 0 }).createImage(REQUEST, "chizpa:rjob-caido:s0");
    const down = clientWith({ baseUrl: "http://127.0.0.1:1/api/v1/partner", maxRetries: 0 });
    const error = await down.getJob(created.job.jobId).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LabUnavailableError);
    expect(error).toMatchObject({ retryable: true });
  });

  it("429: espera lo que pide Retry-After y repite con la misma llave", async () => {
    lab.imageFailures.push({ status: 429, body: { code: "rate_limited", detail: "Despacio", retryAfterSeconds: 0 }, headers: { "retry-after": "0" } });
    const result = await generateLabImages(clientWith(), { ...REQUEST, idempotencyKey: "r429" }, ONE);
    expect(result.jobId).toBe("job_1");
    expect(new Set(lab.calls("POST", "/images").map((post) => headerOf(post, "idempotency-key"))).size).toBe(1);
  });

  it("429 con espera mayor al tope: lanza LabRateLimitedError con retryAfterSeconds", async () => {
    lab.imageFailures.push({ status: 429, body: { code: "rate_limited", detail: "Despacio", retryAfterSeconds: 120 }, headers: { "retry-after": "120" } });
    const error = await generateLabImages(clientWith(), { ...REQUEST, idempotencyKey: "r429-largo" }, ONE).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LabRateLimitedError);
    expect(error).toMatchObject({ status: 429, retryAfterSeconds: 120, retryable: true });
    expect(lab.calls("POST", "/images")).toHaveLength(1);
  });

  it("429 por tope diario de gasto: no es reintentable", async () => {
    lab.imageFailures.push({ status: 429, body: { code: "daily_spend_cap_exceeded", detail: "Tope diario" }, headers: { "retry-after": "0" } });
    const error = await generateLabImages(clientWith(), { ...REQUEST, idempotencyKey: "rcap" }, ONE).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "daily_spend_cap_exceeded", retryable: false });
    expect(lab.calls("POST", "/images")).toHaveLength(1);
  });

  it("timeout de una petición: LabUnavailableError con código timeout", async () => {
    lab.imageFailures.push({ hang: true });
    const error = await generateLabImages(clientWith({ requestTimeoutMs: 60, maxRetries: 0 }), { ...REQUEST, idempotencyKey: "rto" }, ONE).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LabUnavailableError);
    expect(error).toMatchObject({ code: "timeout", retryable: false });
  });

  it("timeout del job: LabTimeoutError con el id; el job sigue vivo en Lab", async () => {
    lab.jobScripts.push({ runningPolls: 10_000 });
    const error = await generateLabImages(clientWith({ jobTimeoutMs: 80 }), { ...REQUEST, idempotencyKey: "rjob" }, ONE).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LabTimeoutError);
    expect(error).toMatchObject({ jobId: "job_1", retryable: true });
    expect(lab.createdJobs()).toBe(1);
  });

  it("la clave de API nunca aparece en los errores", async () => {
    lab.imageFailures.push({ status: 402, body: { code: "insufficient_balance", detail: "Sin saldo" } }, { status: 500 });
    const errors = [
      await generateLabImages(clientWith(), { ...REQUEST, idempotencyKey: "rk1" }, ONE).catch((e: unknown) => e),
      await generateLabImages(clientWith({ maxRetries: 0 }), { ...REQUEST, idempotencyKey: "rk2" }, ONE).catch((e: unknown) => e),
    ] as Error[];
    for (const error of errors) {
      expect(`${error.message} ${error.stack} ${JSON.stringify(error)}`).not.toContain(API_KEY);
    }
  });
});

describe("trabajos fallidos", () => {
  it("un fallo reintentable con un solo intento permitido lanza LabJobFailedError", async () => {
    lab.jobScripts.push({ status: "failed", error: { code: "provider_error", message: "caído", retryable: true } });
    const error = await generateLabImages(clientWith(), { ...REQUEST, idempotencyKey: "rf1" }, ONE).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LabJobFailedError);
    expect(error).toMatchObject({ code: "provider_error", retryable: true, jobId: "job_1" });
  });

  it("con más intentos permitidos crea otro job con una llave nueva (:s1)", async () => {
    lab.jobScripts.push({ status: "failed", error: { code: "provider_error", message: "caído", retryable: true } }, {});
    const result = await generateLabImages(clientWith(), { ...REQUEST, idempotencyKey: "rf2" }, { maxJobAttempts: 2 });
    expect(result.jobId).toBe("job_2");
    expect(lab.calls("POST", "/images").map((post) => headerOf(post, "idempotency-key"))).toEqual(["chizpa:rf2:s0", "chizpa:rf2:s1"]);
  });

  it("al reintentar la cola tras un fallo, la repetición del job fallido no cuenta y se pasa a :s1", async () => {
    lab.jobScripts.push({ status: "failed", error: { code: "provider_error", message: "caído", retryable: true } }, {});
    await expect(generateLabImages(clientWith(), { ...REQUEST, idempotencyKey: "rf3" }, ONE)).rejects.toBeInstanceOf(LabJobFailedError);
    const retry = await generateLabImages(clientWith(), { ...REQUEST, idempotencyKey: "rf3" }, ONE);
    expect(retry.jobId).toBe("job_2");
    const keys = lab.calls("POST", "/images").map((post) => headerOf(post, "idempotency-key"));
    expect(keys).toEqual(["chizpa:rf3:s0", "chizpa:rf3:s0", "chizpa:rf3:s1"]);
  });

  it("content_rejected (no reintentable) falla de inmediato sin crear otro job", async () => {
    lab.jobScripts.push({ status: "failed", error: { code: "content_rejected", message: "contenido no permitido", retryable: false } }, {});
    const error = await generateLabImages(clientWith(), { ...REQUEST, idempotencyKey: "rf4" }, { maxJobAttempts: 3 }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "content_rejected", retryable: false });
    expect(lab.createdJobs()).toBe(1);
  });

  it("un job cancelado no es reintentable", async () => {
    lab.jobScripts.push({ status: "canceled" });
    const error = await generateLabImages(clientWith(), { ...REQUEST, idempotencyKey: "rf5" }, { maxJobAttempts: 3 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LabJobFailedError);
    expect((error as LabError).retryable).toBe(false);
  });
});

describe("guardia de margen en la generación", () => {
  it("precio del catálogo por encima del máximo: no crea ningún job", async () => {
    lab.quotePriceMilli = 5000;
    const error = await generateLabImages(clientWith(), { ...REQUEST, idempotencyKey: "rg1", maxPriceMilli: 4000 }, ONE).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LabPriceGuardError);
    expect(error).toMatchObject({ priceMilli: 5000, maxPriceMilli: 4000, retryable: false });
    expect(lab.calls("POST", "/images")).toHaveLength(0);
  });

  it("precio dentro del máximo: genera usando el catálogo, sin /quote", async () => {
    const result = await generateLabImages(clientWith(), { ...REQUEST, idempotencyKey: "rg2", maxPriceMilli: 1000 }, ONE);
    expect(result.jobId).toBe("job_1");
    expect(lab.calls("GET", "/models")).toHaveLength(1);
    expect(lab.calls("POST", "/quote")).toHaveLength(0);
  });

  it("el precio se calcula por modelo y por cantidad: dos modelos, dos veredictos", async () => {
    lab.extraModels["flux-2"] = 4000;
    const cheap = await generateLabImages(clientWith(), { ...REQUEST, idempotencyKey: "rg-m1", maxPriceMilli: 2000 }, ONE);
    expect(cheap.chargedMilli).toBe(1000);
    const dear = await generateLabImages(clientWith(), { ...REQUEST, model: "flux-2", idempotencyKey: "rg-m2", maxPriceMilli: 2000 }, ONE).catch((e: unknown) => e);
    expect(dear).toBeInstanceOf(LabPriceGuardError);
    expect(dear).toMatchObject({ priceMilli: 4000, maxPriceMilli: 2000 });
    const dearOk = await generateLabImages(clientWith(), { ...REQUEST, model: "flux-2", idempotencyKey: "rg-m3", maxPriceMilli: 4000 }, ONE);
    expect(dearOk.chargedMilli).toBe(4000);
    const pair = await generateLabImages(clientWith(), { ...REQUEST, count: 2, idempotencyKey: "rg-m4", maxPriceMilli: 1999 }, ONE).catch((e: unknown) => e);
    expect(pair).toMatchObject({ priceMilli: 2000, maxPriceMilli: 1999 });
  });

  it("modelo ausente del catálogo: LabModelNotFoundError no reintentable, sin crear job", async () => {
    const error = await generateLabImages(clientWith(), { ...REQUEST, model: "fantasma", idempotencyKey: "rg-nf" }, ONE).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LabModelNotFoundError);
    expect(error).toMatchObject({ code: "model_not_found", retryable: false });
    expect(lab.calls("POST", "/images")).toHaveLength(0);
  });

  it("el catálogo se cachea por TTL: una sola consulta; con TTL 0 se consulta cada vez", async () => {
    const cached = clientWith({ modelsTtlMs: 60_000 });
    await cached.model("seedream-5.0");
    await cached.model("seedream-5.0");
    expect(lab.calls("GET", "/models")).toHaveLength(1);
    resetLabModelsCache();
    lab.requests.length = 0;
    const live = clientWith({ modelsTtlMs: 0 });
    await live.model("seedream-5.0");
    await live.model("seedream-5.0");
    expect(lab.calls("GET", "/models")).toHaveLength(2);
  });

  it("el catálogo cacheado no oculta un cambio de precio pasado el TTL", async () => {
    const client = clientWith({ modelsTtlMs: 1 });
    expect((await client.model("seedream-5.0")).priceMilli).toBe(1000);
    lab.quotePriceMilli = 2500;
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect((await client.model("seedream-5.0")).priceMilli).toBe(2500);
  });

  it("si el job reservó más que el máximo (el precio cambió), lo cancela y falla", async () => {
    lab.jobScripts.push({ reservedMilli: 9000, runningPolls: 5 });
    const error = await generateLabImages(clientWith(), { ...REQUEST, idempotencyKey: "rg3", maxPriceMilli: 2000 }, ONE).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LabPriceGuardError);
    expect(lab.calls("POST", "/jobs/job_1/cancel")).toHaveLength(1);
  });
});

describe("descarga", () => {
  it("si la descarga falla, la repetición recupera el MISMO job sin generar ni cobrar otra vez", async () => {
    lab.downloads.push("server-error");
    const client = clientWith({ maxRetries: 0 });
    await expect(generateLabImages(client, { ...REQUEST, idempotencyKey: "rd1" }, ONE)).rejects.toMatchObject({ status: 500, retryable: true });
    const result = await generateLabImages(client, { ...REQUEST, idempotencyKey: "rd1" }, ONE);
    expect(result.jobId).toBe("job_1");
    expect(lab.createdJobs()).toBe(1);
    expect(lab.calls("POST", "/images").map((post) => headerOf(post, "idempotency-key"))).toEqual(["chizpa:rd1:s0", "chizpa:rd1:s0"]);
  });

  it("rechaza hosts fuera de la lista, redirecciones, tipos que no son imagen y archivos enormes", async () => {
    const client = clientWith({ maxImageBytes: 200 });
    const output = { url: `${lab.origin}/files/job_x.png`, mimeType: "image/png", expiresAt: "2099-01-01T00:00:00Z" };
    await expect(client.download({ ...output, url: "https://evil.example.test/a.png" })).rejects.toMatchObject({ code: "invalid_output" });
    await expect(client.download({ ...output, url: "http://169.254.169.254/latest/meta-data" })).rejects.toMatchObject({ code: "invalid_output" });
    await expect(client.download({ ...output, url: "file:///etc/passwd" })).rejects.toMatchObject({ code: "invalid_output" });
    await expect(client.download({ ...output, url: "ni-url" })).rejects.toMatchObject({ code: "invalid_output" });
    lab.downloads.push("redirect", "html", "big");
    await expect(client.download(output)).rejects.toMatchObject({ code: "invalid_output", status: 302 });
    await expect(client.download(output)).rejects.toMatchObject({ code: "invalid_output" });
    await expect(client.download(output)).rejects.toMatchObject({ code: "invalid_output" });
    expect(lab.calls("GET", "/files/")).toHaveLength(3);
  });
});
