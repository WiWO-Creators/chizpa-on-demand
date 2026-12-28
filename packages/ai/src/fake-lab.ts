/**
 * Servidor HTTP local que imita la API partner de WiwoLab, solo para pruebas del
 * cliente y del worker (como `fake-agent`): nunca se arranca en producción.
 */
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** Petición recibida por el servidor falso. */
export interface FakeLabRequest {
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
  body: unknown;
}

/** Cómo termina un job nuevo. */
export interface FakeLabJobScript {
  /** Estado final; por defecto `succeeded`. */
  status?: "succeeded" | "failed" | "canceled";
  /** Consultas `GET /jobs/:id` que responden `running` antes del estado final (0 = nace terminado). */
  runningPolls?: number;
  error?: { code: string; message: string; retryable?: boolean };
  chargedMilli?: number;
  reservedMilli?: number;
}

/** Fallo de `POST /images` previo a crear el job (consume uno por llamada). */
export interface FakeLabImageFailure {
  status?: number;
  body?: Record<string, unknown>;
  headers?: Record<string, string>;
  /** No responde nunca (prueba de timeout). */
  hang?: boolean;
}

/** Qué sirve la descarga de una imagen. */
export type FakeLabDownload = "ok" | "redirect" | "html" | "big" | "server-error";

export interface FakeLab {
  /** Base de la API (`LAB_API_URL`). */
  url: string;
  /** Origen del servidor (`http://127.0.0.1:puerto`). */
  origin: string;
  requests: FakeLabRequest[];
  /** Fallos que se aplican, en orden, a las próximas llamadas de `POST /images`. */
  imageFailures: FakeLabImageFailure[];
  /** Guiones de los próximos jobs nuevos; sin guion, el job tiene éxito. */
  jobScripts: FakeLabJobScript[];
  /** Respuestas de descarga en orden; sin ellas, la imagen es válida. */
  downloads: FakeLabDownload[];
  /** Precio por imagen de `seedream-5.0` en el catálogo y las cotizaciones. */
  quotePriceMilli: number;
  /** Otros modelos del catálogo y su precio por imagen en millicréditos. */
  extraModels: Record<string, number>;
  /** USD por crédito con que el Lab falso publica `priceUsd`/`creditUsd`; `null` imita un Lab viejo que no los trae. */
  creditUsd: number | null;
  /** USD por crédito propio de modelos concretos (tiene prioridad sobre `creditUsd` en su `priceUsd`). */
  modelCreditUsd: Record<string, number>;
  /** Jobs creados (no cuenta repeticiones por idempotencia). */
  createdJobs: () => number;
  /** Peticiones que coinciden con método y ruta (prefijo, con o sin la base `/api/v1/partner`). */
  calls: (method: string, pathPrefix: string) => FakeLabRequest[];
  /** Borra jobs, llaves, peticiones y colas para empezar otra prueba. */
  reset: () => void;
  close: () => Promise<void>;
}

/** Bytes de un PNG mínimo (1×1). */
export const FAKE_LAB_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

interface StoredJob {
  id: string;
  body: string;
  script: FakeLabJobScript;
  polls: number;
}

const BASE_PATH = "/api/v1/partner";
/** USD por crédito que publica el Lab falso por defecto (el valor provisional de Lab). */
const DEFAULT_CREDIT_USD = 0.00875;

/** Lee el cuerpo completo de una petición. */
async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

/** Responde JSON (o `problem+json` si el estado es de error). */
function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const type = status >= 400 ? "application/problem+json" : "application/json";
  res.writeHead(status, { "content-type": type, ...headers });
  res.end(JSON.stringify(body));
}

/**
 * Arranca el servidor falso en un puerto libre de 127.0.0.1.
 * @returns Controles del servidor; `close()` lo detiene.
 */
export async function startFakeLab(): Promise<FakeLab> {
  const jobs = new Map<string, StoredJob>();
  const keys = new Map<string, string>();
  const requests: FakeLabRequest[] = [];
  const state: Pick<FakeLab, "imageFailures" | "jobScripts" | "downloads" | "quotePriceMilli" | "extraModels" | "creditUsd" | "modelCreditUsd"> = {
    imageFailures: [],
    jobScripts: [],
    downloads: [],
    quotePriceMilli: 1000,
    extraModels: {},
    creditUsd: DEFAULT_CREDIT_USD,
    modelCreditUsd: {},
  };
  let origin = "";

  /** Precio por imagen de cada modelo del catálogo. */
  const prices = (): Record<string, number> => ({ "seedream-5.0": state.quotePriceMilli, ...state.extraModels });

  /** `priceUsd` de un monto en millicréditos del modelo, como lo publica Lab (6 decimales); vacío si imita un Lab viejo. */
  const usdOf = (model: string, milli: number): { priceUsd?: number } => {
    const rate = state.modelCreditUsd[model] ?? state.creditUsd;
    return rate === null ? {} : { priceUsd: Number(((milli / 1000) * rate).toFixed(6)) };
  };

  const view = (job: StoredJob) => {
    const { script } = job;
    const final = script.status ?? "succeeded";
    const done = job.polls >= (script.runningPolls ?? 0);
    const status = done ? final : job.polls === 0 ? "queued" : "running";
    const requested = JSON.parse(job.body) as { model?: string; count?: number };
    const model = requested.model && requested.model in prices() ? requested.model : "seedream-5.0";
    const count = requested.count ?? 1;
    const total = prices()[model]! * count;
    const base = { jobId: job.id, status, model, count, externalRef: null, reservedMilli: script.reservedMilli ?? total, releasedMilli: null };
    if (!done) return { ...base, chargedMilli: null };
    if (final === "succeeded") return { ...base, chargedMilli: script.chargedMilli ?? total, outputs: [{ url: `${origin}/files/${job.id}.png`, mimeType: "image/png", expiresAt: "2099-01-01T00:00:00Z" }] };
    return { ...base, chargedMilli: 0, error: script.error ?? { code: "provider_error", message: "El proveedor falló", retryable: true } };
  };

  const createImage = (req: IncomingMessage, res: ServerResponse, raw: string): void => {
    const failure = state.imageFailures.shift();
    if (failure?.hang) return;
    if (failure) return send(res, failure.status ?? 503, failure.body ?? { code: "provider_error", detail: "falla simulada" }, failure.headers);
    const key = String(req.headers["idempotency-key"] ?? "");
    const known = keys.get(key);
    if (known) {
      const job = jobs.get(known)!;
      if (job.body !== raw) return send(res, 409, { code: "idempotency_conflict", detail: "Misma llave con otro cuerpo" });
      return send(res, 202, view(job), { "idempotent-replayed": "true" });
    }
    const job: StoredJob = { id: `job_${jobs.size + 1}`, body: raw, script: state.jobScripts.shift() ?? {}, polls: 0 };
    jobs.set(job.id, job);
    keys.set(key, job.id);
    send(res, 202, view(job));
  };

  const download = (res: ServerResponse): void => {
    const kind = state.downloads.shift() ?? "ok";
    if (kind === "redirect") {
      res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data" });
      return void res.end();
    }
    if (kind === "server-error") return send(res, 500, { code: "internal", detail: "falla simulada" });
    const html = kind === "html";
    res.writeHead(200, { "content-type": html ? "text/html" : "image/png" });
    res.end(html ? "<html></html>" : kind === "big" ? Buffer.alloc(FAKE_LAB_PNG.length * 400, 1) : FAKE_LAB_PNG);
  };

  const route = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = req.method ?? "GET";
    const path = (req.url ?? "/").split("?")[0]!;
    const raw = await readBody(req);
    requests.push({ method, path: req.url ?? path, headers: req.headers, body: raw ? JSON.parse(raw) : undefined });
    if (method === "GET" && path.startsWith("/files/")) return download(res);
    const sub = path.startsWith(BASE_PATH) ? path.slice(BASE_PATH.length) : null;
    if (sub === null) return send(res, 404, { code: "not_found" });
    if (method === "POST" && sub === "/images") return createImage(req, res, raw);
    if (method === "POST" && sub === "/quote") {
      const asked = (JSON.parse(raw) as { model?: string; params?: { count?: number } });
      const unit = prices()[asked.model ?? ""];
      if (unit === undefined) return send(res, 400, { code: "validation_error", detail: "Modelo desconocido" });
      const count = asked.params?.count ?? 1;
      const model = asked.model ?? "";
      const unitUsd = usdOf(model, unit).priceUsd;
      const usd = unitUsd === undefined ? {} : { unitPriceUsd: unitUsd, priceUsd: usdOf(model, unit * count).priceUsd, creditUsd: state.modelCreditUsd[model] ?? state.creditUsd };
      return send(res, 200, { quoteId: "q_1", model, count, unitPriceMilli: unit, priceMilli: unit * count, ...usd, priceVersion: "v1", expiresAt: "2099-01-01T00:00:00Z" });
    }
    if (method === "GET" && sub === "/models") {
      const models = Object.entries(prices()).map(([model, priceMilli]) => ({ model, label: model, type: "image", priceMilli, ...usdOf(model, priceMilli), maxCount: 4, aspectRatios: ["1:1"], defaultAspectRatio: "1:1", maxReferences: 4, maxPromptChars: 2000 }));
      return send(res, 200, { models, ...(state.creditUsd === null ? {} : { creditUsd: state.creditUsd }), priceVersion: "v1" });
    }
    if (method === "GET" && sub === "/balance") return send(res, 200, { balanceMilli: 50_000, heldMilli: 1000, availableMilli: 49_000 });
    if (method === "GET" && sub === "/usage") return send(res, 200, { data: [], nextCursor: null });
    const jobMatch = /^\/jobs\/([^/]+)(\/cancel)?$/.exec(sub);
    const job = jobMatch ? jobs.get(jobMatch[1]!) : undefined;
    if (!job) return send(res, 404, { code: "not_found", detail: "Job inexistente" });
    if (method === "POST" && jobMatch![2]) {
      job.script = { ...job.script, status: "canceled" };
      job.polls = Number.MAX_SAFE_INTEGER;
      return send(res, 200, view(job));
    }
    job.polls++;
    return send(res, 200, view(job));
  };

  const server: Server = createServer((req, res) => {
    route(req, res).catch(() => send(res, 500, { code: "internal" }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url: `${origin}${BASE_PATH}`,
    origin,
    requests,
    imageFailures: state.imageFailures,
    jobScripts: state.jobScripts,
    downloads: state.downloads,
    get quotePriceMilli() {
      return state.quotePriceMilli;
    },
    set quotePriceMilli(value: number) {
      state.quotePriceMilli = value;
    },
    extraModels: state.extraModels,
    get creditUsd() {
      return state.creditUsd;
    },
    set creditUsd(value: number | null) {
      state.creditUsd = value;
    },
    modelCreditUsd: state.modelCreditUsd,
    createdJobs: () => jobs.size,
    reset: () => {
      jobs.clear();
      keys.clear();
      requests.length = 0;
      state.imageFailures.length = 0;
      state.jobScripts.length = 0;
      state.downloads.length = 0;
      state.quotePriceMilli = 1000;
      state.creditUsd = DEFAULT_CREDIT_USD;
      for (const model of Object.keys(state.extraModels)) delete state.extraModels[model];
      for (const model of Object.keys(state.modelCreditUsd)) delete state.modelCreditUsd[model];
    },
    calls: (method, pathPrefix) => requests.filter((request) => request.method === method && (request.path.startsWith(pathPrefix) || request.path.startsWith(`${BASE_PATH}${pathPrefix}`))),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
