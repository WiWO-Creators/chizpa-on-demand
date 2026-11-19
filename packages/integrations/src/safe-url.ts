import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/** URL que no se puede usar como destino (no es HTTPS o apunta a una red interna). */
export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

/** Rangos IPv4 privados, de loopback, link-local y reservados. */
const PRIVATE_V4 = [
  [0x00000000, 8],
  [0x0a000000, 8],
  [0x64400000, 10],
  [0x7f000000, 8],
  [0xa9fe0000, 16],
  [0xac100000, 12],
  [0xc0000000, 24],
  [0xc0a80000, 16],
  [0xc6120000, 15],
  [0xe0000000, 3],
] as const;

/**
 * Indica si una IPv4 es de una red interna.
 * @param ip Dirección en formato decimal con puntos.
 */
function isPrivateV4(ip: string): boolean {
  const value = ip.split(".").reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
  return PRIVATE_V4.some(([base, bits]) => value >>> (32 - bits) === base >>> (32 - bits));
}

/**
 * Indica si una IP (v4 o v6) es de una red interna.
 * @param ip Dirección IP.
 */
export function isPrivateIp(ip: string): boolean {
  if (isIP(ip) === 4) return isPrivateV4(ip);
  const lower = ip.toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  if (mapped) return isPrivateV4(mapped[1]!);
  return lower === "::" || lower === "::1" || /^f[cd]/.test(lower) || /^fe[89ab]/.test(lower);
}

/**
 * Exige que la URL sea HTTPS y que su host resuelva solo a IPs públicas
 * (evita SSRF hacia la red interna del VPS).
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
