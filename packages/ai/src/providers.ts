/**
 * Registro único de proveedores de IA: cada uno declara las variables de
 * entorno que necesita y cómo crear su modelo de lenguaje y, si lo soporta,
 * su modelo de imagen. Agregar un proveedor es agregar una entrada aquí.
 */
import { anthropic } from "@ai-sdk/anthropic";
import { google } from "@ai-sdk/google";
import { openai } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { xai } from "@ai-sdk/xai";
import { type ImageModel, type LanguageModel, wrapLanguageModel } from "ai";
import { usageMiddleware } from "./usage";

export type Env = Record<string, string | undefined>;

interface ProviderSpec {
  /** Variables de entorno obligatorias (no vacías). */
  requiredEnv: readonly string[];
  /** Ausente si el proveedor no genera texto (Lab, hasta la fase de chat). */
  language?(model: string, env: Env): LanguageModel;
  /** Ausente si el proveedor no genera imágenes por el AI SDK. */
  image?(model: string, env: Env): ImageModel;
  /** Genera imágenes con su propio cliente HTTP, sin pasar por el AI SDK (ver `lab.ts` y `generateImages`). */
  directImages?: true;
}

/**
 * Cliente para cualquier endpoint compatible con OpenAI (BytePlus ModelArk, vLLM, etc.).
 * Solo se llama tras validar `OPENAI_COMPATIBLE_BASE_URL` y `OPENAI_COMPATIBLE_API_KEY`.
 */
function compatibleClient(env: Env) {
  return createOpenAICompatible({
    name: "openai-compatible",
    baseURL: env.OPENAI_COMPATIBLE_BASE_URL!,
    apiKey: env.OPENAI_COMPATIBLE_API_KEY!,
  });
}

const SPECS = {
  xai: { requiredEnv: ["XAI_API_KEY"], language: (model) => xai(model), image: (model) => xai.image(model) },
  openai: { requiredEnv: ["OPENAI_API_KEY"], language: (model) => openai(model), image: (model) => openai.image(model) },
  google: { requiredEnv: ["GOOGLE_GENERATIVE_AI_API_KEY"], language: (model) => google(model), image: (model) => google.image(model) },
  anthropic: { requiredEnv: ["ANTHROPIC_API_KEY"], language: (model) => anthropic(model) },
  "openai-compatible": {
    requiredEnv: ["OPENAI_COMPATIBLE_BASE_URL", "OPENAI_COMPATIBLE_API_KEY"],
    language: (model, env) => compatibleClient(env).chatModel(model),
    image: (model, env) => compatibleClient(env).imageModel(model),
  },
  /** WiwoLab (API partner): solo imágenes por ahora. Se activa con `IMAGE_MODEL=lab:<modelo>`. */
  lab: { requiredEnv: ["LAB_API_URL", "LAB_API_KEY"], directImages: true },
} satisfies Record<string, ProviderSpec>;

export type Provider = keyof typeof SPECS;

export const PROVIDERS = Object.keys(SPECS) as Provider[];

/**
 * Indica si un texto es un proveedor registrado.
 * @param value Prefijo de una ruta `proveedor:modelo`.
 */
export function isProvider(value: string): value is Provider {
  return Object.hasOwn(SPECS, value);
}

/**
 * Indica si el proveedor genera imágenes.
 * @param provider Proveedor registrado.
 */
export function supportsImages(provider: Provider): boolean {
  return "image" in SPECS[provider] || "directImages" in SPECS[provider];
}

/**
 * Indica si el proveedor genera texto.
 * @param provider Proveedor registrado.
 */
export function supportsLanguage(provider: Provider): boolean {
  return "language" in SPECS[provider];
}

/**
 * Indica si el proveedor genera imágenes con su propio cliente (no por el AI SDK).
 * @param provider Proveedor registrado.
 */
export function usesDirectImages(provider: Provider): boolean {
  return "directImages" in SPECS[provider];
}

/**
 * Verifica que estén definidas las variables del proveedor.
 * @param provider Proveedor registrado.
 * @param env Variables de entorno.
 * @throws Error indicando qué variables faltan.
 */
export function assertEnv(provider: Provider, env: Env): void {
  const missing = SPECS[provider].requiredEnv.filter((name) => !env[name]?.trim());
  if (missing.length > 0) throw new Error(`Falta ${missing.join(" y ")} para usar el proveedor de IA "${provider}"`);
}

/**
 * Crea el modelo de lenguaje de un proveedor.
 * @param provider Proveedor registrado.
 * @param model Id del modelo en ese proveedor.
 * @param env Variables de entorno (por defecto `process.env`).
 * @throws Error si el proveedor no genera texto o faltan sus credenciales.
 */
export function createLanguageModel(provider: Provider, model: string, env: Env = process.env): LanguageModel {
  const spec: ProviderSpec = SPECS[provider];
  if (!spec.language) throw new Error(`El proveedor de IA "${provider}" no genera texto`);
  assertEnv(provider, env);
  const language = spec.language(model, env);
  return typeof language === "string" ? language : wrapLanguageModel({ model: language, middleware: usageMiddleware });
}

/**
 * Crea el modelo de imagen de un proveedor.
 * @param provider Proveedor registrado.
 * @param model Id del modelo en ese proveedor.
 * @param env Variables de entorno (por defecto `process.env`).
 * @throws Error si el proveedor no genera imágenes por el AI SDK o faltan sus credenciales.
 */
export function createImageModel(provider: Provider, model: string, env: Env = process.env): ImageModel {
  const spec: ProviderSpec = SPECS[provider];
  if (spec.directImages) throw new Error(`El proveedor de IA "${provider}" genera imágenes con su propio cliente (usa generateImages)`);
  if (!spec.image) throw new Error(`El proveedor de IA "${provider}" no genera imágenes`);
  assertEnv(provider, env);
  return spec.image(model, env);
}
