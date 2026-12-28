/** Instancias de modelos del AI SDK según la configuración. */
import type { LanguageModel } from "ai";
import type { AiConfig, ModelRoute } from "./config";
import { fakeAgentModel } from "./fake-agent";
import { createLanguageModel, type Env } from "./providers";

/**
 * Modelo de lenguaje para una ruta.
 * @param route Proveedor y modelo.
 * @param env Variables de entorno (por defecto `process.env`).
 * @throws Error si faltan las credenciales del proveedor.
 */
export function languageModel(route: ModelRoute, env: Env = process.env): LanguageModel {
  return createLanguageModel(route.provider, route.model, env);
}

/**
 * Modelos del agente en orden de preferencia (la cadena configurada). El
 * primario exige sus credenciales; los respaldos sin credenciales se omiten,
 * así un entorno con una sola clave sigue arrancando.
 * @param config Configuración de IA.
 * @param env Variables de entorno (por defecto `process.env`).
 * @throws Error si faltan las credenciales del modelo primario.
 */
export function agentModels(config: AiConfig, env: Env = process.env): LanguageModel[] {
  if (config.fake) return [fakeAgentModel()];
  const [primary, ...fallbacks] = config.agentChain;
  const models = [languageModel(primary!, env)];
  for (const route of fallbacks) {
    try {
      models.push(languageModel(route, env));
    } catch {
      // Respaldo sin credenciales: la cadena sigue con los demás.
    }
  }
  return models;
}
