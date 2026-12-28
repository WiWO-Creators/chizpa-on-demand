/**
 * Fetch de URLs externas a prueba de SSRF: solo http/https en puertos 80/443,
 * IPs públicas (validadas al conectar, lo que cubre el DNS rebinding),
 * redirecciones manuales revalidadas, tiempo y tamaño acotados.
 */
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";
import { Agent, fetch } from "undici";

export const SCRAPE_USER_AGENT = "ChizpaBot/1.0 (+https://chizpa.com/bot)";
const ALLOWED_PORTS = new Set(["", "80", "443"]);
const MAX_REDIRECTS = 5;

export interface FetchLimits {
  /** Bytes máximos del cuerpo. */
  maxBytes: number;
  /** Tiempo total por petición (incluye redirecciones). */
  timeoutMs: number;
  /** Prefijos de content-type aceptados (vacío = cualquiera). */
  accept: string[];
}

export interface FetchedResource {
  url: string;
  status: number;
  contentType: string;
  body: Uint8Array;
}

export class ScrapeError extends Error {
  constructor(
    readonly reason: "blocked" | "status" | "type" | "size" | "timeout" | "network" | "robots",
    message: string,
  ) {
    super(message);
    this.name = "ScrapeError";
  }
}

/**
 * Indica si una IP es enrutable públicamente (unicast global).
 * @param address IPv4 o IPv6.
 */
export function isPublicAddress(address: string): boolean {
  if (!ipaddr.isValid(address)) return false;
  let parsed = ipaddr.parse(address);
  if (parsed.kind() === "ipv6") {
    const v6 = parsed as ipaddr.IPv6;
    if (v6.isIPv4MappedAddress()) parsed = v6.toIPv4Address();
    // ::/96 (IPv4 compatible, p. ej. ::7f00:1) no es unicast global aunque ipaddr.js lo clasifique así.
    else if (v6.parts.slice(0, 6).every((part) => part === 0)) return false;
  }
  return parsed.range() === "unicast";
}

/**
 * Valida esquema, puerto, credenciales y host literal de una URL.
 * @param raw URL candidata.
 * @param allowHosts Hosts literales exentos de los filtros (solo pruebas locales).
 * @throws ScrapeError blocked si no es apta.
 */
export function assertFetchableUrl(raw: string, allowHosts: readonly string[] = []): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ScrapeError("blocked", "URL inválida.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new ScrapeError("blocked", "Solo se aceptan URLs http(s).");
  if (url.username || url.password) throw new ScrapeError("blocked", "La URL no puede llevar credenciales.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (allowHosts.includes(host)) return url;
  if (!ALLOWED_PORTS.has(url.port)) throw new ScrapeError("blocked", "Puerto no permitido.");
  if (isIP(host) && !isPublicAddress(host)) throw new ScrapeError("blocked", "Dirección no permitida.");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal")) {
    throw new ScrapeError("blocked", "Host no permitido.");
  }
  return url;
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/**
 * `lookup` para undici que rechaza destinos privados tras resolver el DNS.
 */
export function publicLookup(hostname: string, options: { all?: boolean }, callback: LookupCallback): void {
  dnsLookup(hostname, { all: true }, (error, addresses) => {
    if (error) return callback(error, []);
    if (addresses.length === 0 || addresses.some((entry) => !isPublicAddress(entry.address))) {
      return callback(Object.assign(new Error("Destino privado bloqueado."), { code: "EBLOCKED" }), []);
    }
    if (options.all) return callback(null, addresses);
    return callback(null, addresses[0]!.address, addresses[0]!.family);
  });
}

/**
 * Lee el cuerpo respetando el máximo de bytes.
 * @throws ScrapeError size si se excede.
 */
async function readCapped(body: AsyncIterable<Uint8Array> | null, maxBytes: number): Promise<Uint8Array> {
  if (!body) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of body) {
    total += chunk.byteLength;
    if (total > maxBytes) throw new ScrapeError("size", "El recurso supera el tamaño permitido.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export interface SafeFetcher {
  /**
   * Descarga un recurso con las protecciones activas.
   * @param url URL absoluta.
   * @param limits Tamaño, tiempo y tipos aceptados.
   * @throws ScrapeError con el motivo.
   */
  get(url: string, limits: FetchLimits): Promise<FetchedResource>;
  close(): Promise<void>;
}

/**
 * Agente de undici que solo conecta a IPs públicas: la IP se valida en el
 * mismo `lookup` que se usa para conectar, así un cambio de DNS entre la
 * validación y la conexión (DNS rebinding) no puede llevar a una red interna.
 */
export function createPublicAgent(): Agent {
  return new Agent({
    connect: { timeout: 5_000, lookup: publicLookup },
    headersTimeout: 10_000,
    bodyTimeout: 10_000,
    connections: 8,
  });
}

/**
 * `fetch` con la forma del global que conecta solo a IPs públicas (ver
 * `createPublicAgent`). No sigue ni valida redirecciones: quien lo use debe
 * pasar `redirect: "manual"` o revalidar cada salto.
 * @returns Función compatible con `fetch`.
 */
export function createPublicFetch(): typeof globalThis.fetch {
  const dispatcher = createPublicAgent();
  return ((input: string | URL, init?: object) => fetch(input, { ...init, dispatcher })) as unknown as typeof globalThis.fetch;
}

/**
 * Crea un fetcher con su propio pool de conexiones.
 * @param options `allowHosts`: IPs literales exentas del filtro (solo tests).
 */
export function createSafeFetcher(options: { allowHosts?: string[] } = {}): SafeFetcher {
  const allowHosts = options.allowHosts ?? [];
  const dispatcher = createPublicAgent();

  async function get(raw: string, limits: FetchLimits): Promise<FetchedResource> {
    const signal = AbortSignal.timeout(limits.timeoutMs);
    let url = assertFetchableUrl(raw, allowHosts);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const response = await fetch(url, {
        dispatcher,
        redirect: "manual",
        signal,
        headers: { "user-agent": SCRAPE_USER_AGENT, accept: limits.accept.join(",") || "*/*" },
      }).catch((error: unknown) => {
        if (signal.aborted) throw new ScrapeError("timeout", "Tiempo de espera agotado.");
        const blocked = (error as { cause?: { code?: string } }).cause?.code === "EBLOCKED";
        throw new ScrapeError(blocked ? "blocked" : "network", blocked ? "Destino privado bloqueado." : "No se pudo conectar.");
      });
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location) {
        await response.body?.cancel();
        url = assertFetchableUrl(new URL(location, url).toString(), allowHosts);
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new ScrapeError("status", `Respuesta ${response.status}.`);
      }
      const contentType = (response.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
      if (limits.accept.length > 0 && !limits.accept.some((prefix) => contentType.startsWith(prefix))) {
        await response.body?.cancel();
        throw new ScrapeError("type", `Tipo no aceptado: ${contentType || "desconocido"}.`);
      }
      const declared = Number(response.headers.get("content-length") ?? 0);
      if (declared > limits.maxBytes) {
        await response.body?.cancel();
        throw new ScrapeError("size", "El recurso supera el tamaño permitido.");
      }
      const body = await readCapped(response.body, limits.maxBytes).catch((error: unknown) => {
        if (error instanceof ScrapeError) throw error;
        throw new ScrapeError(signal.aborted ? "timeout" : "network", "Falló la descarga.");
      });
      return { url: url.toString(), status: response.status, contentType, body };
    }
    throw new ScrapeError("blocked", "Demasiadas redirecciones.");
  }

  return { get, close: () => dispatcher.close() };
}
