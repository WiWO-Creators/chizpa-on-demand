import { createFakeSocialProvider, createZernioProvider, type SocialProvider } from "./social";

export * from "./blog";
export * from "./crypto";
export * from "./safe-url";
export * from "./social";

const ZERNIO_DEFAULT_URL = "https://zernio.com/api";
const ZERNIO_DEFAULT_TIMEOUT_MS = 15_000;

/**
 * Proveedor social según el entorno. Sin `SOCIAL_PROVIDER=zernio` se usa el
 * falso, así desarrollo y pruebas nunca publican en redes reales.
 * @param env Variables de entorno.
 * @throws Error si se pide Zernio sin `ZERNIO_API_KEY`.
 */
export function socialProviderFromEnv(env: Record<string, string | undefined> = process.env): SocialProvider {
  if (env.SOCIAL_PROVIDER !== "zernio") return createFakeSocialProvider();
  if (!env.ZERNIO_API_KEY) throw new Error("SOCIAL_PROVIDER=zernio requiere ZERNIO_API_KEY.");
  return createZernioProvider({
    apiKey: env.ZERNIO_API_KEY,
    baseUrl: env.ZERNIO_BASE_URL ?? ZERNIO_DEFAULT_URL,
    timeoutMs: Number(env.ZERNIO_TIMEOUT_MS ?? ZERNIO_DEFAULT_TIMEOUT_MS),
  });
}
