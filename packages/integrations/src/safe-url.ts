import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isPublicAddress } from "@chizpa/scrape/safe-fetch";

/** URL que no se puede usar como destino (no es HTTPS o apunta a una red interna). */
export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

/**
 * Indica si una IP (v4 o v6) no es enrutable públicamente: redes internas,
 * loopback, link-local, reservadas y las formas IPv6 que embeben IPv4
 * (mapeadas, compatibles, NAT64 y 6to4). Comparte la lista con el fetcher de scraping.
 * @param ip Dirección IP.
 */
export function isPrivateIp(ip: string): boolean {
  return !isPublicAddress(ip);
}

/**
 * Exige que la URL sea HTTPS y que su host resuelva solo a IPs públicas
 * (evita SSRF hacia la red interna del VPS). Es una validación temprana: la
 * conexión real se fija a IPs públicas con `createPublicFetch`.
 * @param raw URL elegida por el usuario.
 * @param resolve Resolución DNS (inyectable en pruebas).
 * @returns La URL normalizada.
 * @throws UnsafeUrlError si no es HTTPS, no resuelve o apunta a una red interna.
 */
export async function assertPublicUrl(
  raw: string,
  resolve: (host: string) => Promise<string[]> = async (host) => (await lookup(host, { all: true })).map((entry) => entry.address),
): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeUrlError("La URL no es válida.");
  }
  if (url.protocol !== "https:") throw new UnsafeUrlError("La URL debe usar HTTPS.");
  if (url.username || url.password) throw new UnsafeUrlError("La URL no puede incluir credenciales.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  let addresses: string[];
  try {
    addresses = isIP(host) ? [host] : await resolve(host);
  } catch {
    throw new UnsafeUrlError("No pudimos resolver el dominio.");
  }
  if (addresses.length === 0 || addresses.some(isPrivateIp)) throw new UnsafeUrlError("La URL apunta a una red interna.");
  return url;
}
