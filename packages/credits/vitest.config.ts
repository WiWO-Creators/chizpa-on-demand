import { defineConfig } from "vitest/config";

/**
 * Los tests con base comparten Postgres y las tareas de otorgamiento recorren
 * todas las suscripciones: en paralelo se otorgarían créditos entre sí.
 */
export default defineConfig({ test: { fileParallelism: false } });
