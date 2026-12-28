/**
 * Medición de tokens de los modelos de lenguaje dentro de un job. Los
 * generadores de texto devuelven solo el resultado; un middleware del modelo
 * anota el uso real en el colector activo (`AsyncLocalStorage`), sin cambiar
 * la firma de cada generador. Fuera de un colector no hace nada.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { LanguageModelMiddleware } from "ai";

/** Uso acumulado de los modelos de lenguaje durante una operación. */
export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  /** Llamadas al modelo. */
  calls: number;
  /** Proveedor y modelo de la última llamada, o `null` si no hubo ninguna. */
  provider: string | null;
  model: string | null;
  /** Costo facturado por un proveedor externo (Lab), en millicréditos; ausente si no hubo. */
  externalCostMilli?: number;
  /** Job del proveedor externo que originó `externalCostMilli`. */
  externalJobId?: string;
}

const collectors = new AsyncLocalStorage<LlmUsage>();

/** Colector sin uso registrado. */
export function emptyUsage(): LlmUsage {
  return { inputTokens: 0, outputTokens: 0, calls: 0, provider: null, model: null };
}

/**
 * Ejecuta una operación y devuelve, junto a su resultado, los tokens que
 * consumieron los modelos de lenguaje llamados dentro de ella.
 * @param run Operación a medir.
 * @param usage Colector a llenar; quien lo entrega conserva el uso medido aunque `run` falle.
 * @returns Resultado y uso acumulado.
 * @throws El error de `run`, sin alterarlo.
 */
export async function collectUsage<T>(run: () => Promise<T>, usage: LlmUsage = emptyUsage()): Promise<{ result: T; usage: LlmUsage }> {
  const result = await collectors.run(usage, run);
  return { result, usage };
}

/**
 * Anota en el colector activo lo que un proveedor externo cobró por la operación
 * (Lab informa `chargedMilli`). Fuera de un colector no hace nada.
 * @param costMilli Cobro en millicréditos del proveedor.
 * @param jobId Id del job del proveedor, para la trazabilidad.
 */
export function recordExternalCost(costMilli: number, jobId: string): void {
  const usage = collectors.getStore();
  if (!usage) return;
  usage.externalCostMilli = (usage.externalCostMilli ?? 0) + costMilli;
  usage.externalJobId = jobId;
}

/** Middleware que suma el uso de cada llamada al colector activo, si existe. */
export const usageMiddleware: LanguageModelMiddleware = {
  wrapGenerate: async ({ doGenerate, model }) => {
    const result = await doGenerate();
    const usage = collectors.getStore();
    if (usage) {
      usage.inputTokens += result.usage.inputTokens.total ?? 0;
      usage.outputTokens += result.usage.outputTokens.total ?? 0;
      usage.calls += 1;
      usage.provider = model.provider;
      usage.model = model.modelId;
    }
    return result;
  },
};
