/** Instancias de modelos del AI SDK según la configuración. */
import { openai } from "@ai-sdk/openai";
import { xai } from "@ai-sdk/xai";
import type { LanguageModel } from "ai";
import type { AiConfig, ModelRoute } from "./config";
import { fakeAgentModel } from "./fake-agent";

/**
 * Modelo de lenguaje para una ruta.
 * @param route Proveedor y modelo.
 */
export function languageModel(route: ModelRoute): LanguageModel {
  return route.provider === "xai" ? xai(route.model) : openai(route.model);
}

/**
 * Modelos del agente en orden de preferencia (primario y fallback).
 * @param config Configuración de IA.
 */
export function agentModels(config: AiConfig): LanguageModel[] {
  if (config.fake) return [fakeAgentModel()];
  return [languageModel(config.agent), languageModel(config.agentFallback)];
}
