/**
 * Ruteo de modelos por capacidad. Se configura con variables de entorno:
 * `AI_PROVIDER=fake` fuerza el modo de prueba; `AGENT_MODEL`, `TEXT_MODEL` e
 * `IMAGE_MODEL` usan el formato `proveedor:modelo` (por ejemplo `xai:grok-4`).
 */
export type Provider = "xai" | "openai";

export interface ModelRoute {
  provider: Provider;
  model: string;
}

export interface AiConfig {
  fake: boolean;
  agent: ModelRoute;
  agentFallback: ModelRoute;
  text: ModelRoute;
  image: ModelRoute;
}

const DEFAULTS = {
  agent: "xai:grok-4",
  agentFallback: "openai:gpt-5-mini",
  text: "xai:grok-4",
  image: "openai:gpt-image-1",
} as const;

/**
 * Interpreta `proveedor:modelo`.
 * @param value Texto de la variable.
 * @throws Error si el proveedor no es soportado.
 */
export function parseRoute(value: string): ModelRoute {
  const [provider, ...rest] = value.split(":");
  const model = rest.join(":");
  if ((provider !== "xai" && provider !== "openai") || !model) throw new Error(`Ruta de modelo inválida: ${value}`);
  return { provider, model };
}

/**
 * Lee la configuración de IA del entorno.
 * @param env Variables (por defecto `process.env`).
 */
export function aiConfig(env: Record<string, string | undefined> = process.env): AiConfig {
  return {
    fake: env.AI_PROVIDER === "fake",
    agent: parseRoute(env.AGENT_MODEL ?? DEFAULTS.agent),
    agentFallback: parseRoute(env.AGENT_FALLBACK_MODEL ?? DEFAULTS.agentFallback),
    text: parseRoute(env.TEXT_MODEL ?? DEFAULTS.text),
    image: parseRoute(env.IMAGE_MODEL ?? DEFAULTS.image),
  };
}
